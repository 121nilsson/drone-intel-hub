import type { SettledFacts } from "@/entities/drone/settled-facts";
import type { Candidate } from "@/entities/drone/types";
import type { CandidateRepository } from "@/shared/contracts/repository";
import type { DocumentStore, VersionedDoc } from "@/shared/contracts/store";
import { CachedRepository } from "./cached-repository";

/** Older than this, and not followed by any page since, the candidates are read again before use. */
export const CANDIDATES_BEHIND_MS = 120_000;

export class LocalCandidateRepository
  extends CachedRepository<"candidates">
  implements CandidateRepository
{
  constructor() {
    super("candidates", []);
  }
  /** The store to read when somebody first asks for the candidates; null when nothing waits. */
  private deferred: DocumentStore | null = null;
  private loading: Promise<void> | null = null;
  private loadingQueue: Promise<void> | null = null;
  /** Only the candidates the Queue page shows are here; `load` brings the rest. */
  private partial = false;
  private settledRead: SettledFacts | null = null;
  /** When the cache last matched the store. Null after a direct `attach`, which never falls behind. */
  private comparedAt: number | null = null;

  /**
   * Take the store without reading it. The collection holds every reading ever made (22,690 of
   * them, 132 MB as sent, on 2026-12-23), and a page load that fetched it before showing anything
   * spent most of its time on documents only the queue, an evaluation, a removal and the Sources
   * page's own queue run look at.
   *
   * From then until `load` has run, `list` throws: an empty answer would read as "no analyst has
   * rejected this name". So does a write, which would not reach the store, until `loadQueue` or
   * `load` has run.
   */
  attachLater(store: DocumentStore) {
    this.deferred = store;
    this.loading = null;
    this.loadingQueue = null;
    this.partial = false;
    this.settledRead = null;
  }
  override async attach(store: DocumentStore) {
    await super.attach(store);
    this.comparedAt = store === this.deferred ? Date.now() : null;
    this.deferred = null;
    this.partial = false;
    this.settledRead = null;
    // The base class says nothing when it seeds an empty collection, but `loaded` has changed.
    this.emit();
  }
  /**
   * Read the deferred collection once, and later what changed in it while no page followed it. A
   * failed read is thrown and can be tried again.
   */
  load(): Promise<void> {
    if (this.loaded && !this.behind) return Promise.resolve();
    if (!this.store && !this.deferred)
      return Promise.reject(new Error("The storage is not open yet."));
    if (!this.loading) {
      const loading = this.readAll().finally(() => {
        if (this.loading === loading) this.loading = null;
      });
      this.loading = loading;
    }
    return this.loading;
  }
  private async readAll() {
    // The queue first, if it is on its way: an edit made on it must not meet an older answer.
    await this.loadingQueue?.catch(() => {});
    if (this.deferred) return this.attach(this.deferred);
    if (this.partial) return this.readTheRest();
    return this.catchUp();
  }
  /**
   * Read the candidates the Queue page shows, and what the settled ones add up to, without reading
   * those: 12 of 162 MB on 2027-01-01. `list` keeps throwing, since most of them are not here; the
   * page reads `inQueue` and `settled`. A store that cannot tell them apart gives all of them.
   */
  loadQueue(): Promise<void> {
    // While the rest is on its way to a tab that has the queue, the queue need not wait for it.
    if (this.loading && !this.partial) return this.loading;
    if (this.queueLoaded && !this.behind) return Promise.resolve();
    if (this.loaded || !(this.store ?? this.deferred)?.queueReader) return this.load();
    if (!this.loadingQueue) {
      const loading = (this.deferred ? this.readQueue(this.deferred) : this.catchUp()).finally(
        () => {
          if (this.loadingQueue === loading) this.loadingQueue = null;
        },
      );
      this.loadingQueue = loading;
    }
    return this.loadingQueue;
  }
  private async readQueue(store: DocumentStore) {
    const reader = store.queueReader!;
    const [rows, facts] = await Promise.all([reader.queue(new Map()), reader.settledFacts()]);
    if (this.deferred !== store) return;
    this.store = store;
    this.deferred = null;
    this.partial = true;
    this.settledRead = facts;
    this.comparedAt = Date.now();
    this.take(rows);
  }
  /**
   * From the queue to all of them. It takes seconds and the page can be edited meanwhile, so an
   * answer that an edit or a refresh overtook is not taken but compared again, which is quick.
   */
  private async readTheRest() {
    const store = this.store!;
    let held = this.lastRead();
    for (let attempt = 0; attempt < 5; attempt++) {
      await this.flush();
      const before = this.items;
      let rows = await super.readStored(store, held);
      if (!this.partial || this.store !== store) return;
      if (!rows) {
        // Never initialised, which the queue's read cannot tell from empty: as `attach` does.
        await store.seed(this.collection, []);
        rows = [];
      }
      if (this.items === before && !this.busy) {
        this.partial = false;
        this.settledRead = null;
        this.comparedAt = Date.now();
        this.take(rows);
        return;
      }
      held = new Map(rows.map((row) => [row.doc.id, row]));
    }
    throw new Error("The candidates kept changing while they were read.");
  }
  protected override async readStored(
    store: DocumentStore,
    held: ReadonlyMap<string, VersionedDoc<Candidate>>,
  ) {
    const reader = this.partial && store.queueReader;
    if (!reader) return super.readStored(store, held);
    // One returned to the queue was read by itself and is not among `held` yet.
    const also = this.items.filter((c) => !held.has(c.id)).map((c) => c.id);
    const [rows, facts] = await Promise.all([reader.queue(held, also), reader.settledFacts()]);
    if (this.partial && JSON.stringify(facts) !== JSON.stringify(this.settledRead)) {
      this.settledRead = facts;
      this.emit();
    }
    return rows;
  }
  /** A read that a write overtook is dropped, so it is made again until one has been taken. */
  private async catchUp() {
    for (let attempt = 0; attempt < 5; attempt++) {
      await this.flush();
      await this.reload(() => !this.busy);
      if (!this.behind) return;
    }
    throw new Error("The candidates kept changing while they were read.");
  }
  /**
   * With `apply`, a refresh: an answer that an edit overtook is dropped, also when the edit has
   * reached the store by now, since the answer may be from before it. Without, a write that met a
   * conflict asks for the stored copy.
   */
  override async reload(apply?: () => boolean) {
    const before = this.items;
    const wasBehind = this.behind;
    const partial = this.partial;
    await super.reload(() => {
      // The queue's answer must not replace all of them, which arrived while it was read.
      if (partial !== this.partial) return false;
      if (apply && (this.items !== before || !apply())) return false;
      if (this.comparedAt !== null) this.comparedAt = Date.now();
      return true;
    });
    // The base class says nothing when no document changed, but `behind` has.
    if (wasBehind && !this.behind) this.emit();
  }
  /**
   * A candidate put back where it was may still count as settled, or not, in `settled`: a discarded
   * name stayed "learned as not a system" after its undo. Nobody waits for this; if it fails, the
   * next refresh does it.
   */
  private rereadAfterReturn(c: Partial<Candidate>) {
    if (!this.partial || (c.status !== "pending" && !c.agedOut)) return;
    void this.flush()
      .then(() => this.reload(() => !this.busy))
      .catch((e: unknown) => console.warn("[store] the queue could not be read again", e));
  }
  /**
   * The background refresh passes these by while no page follows them: they are the largest
   * collection, and `load` catches up when a page asks for them again.
   */
  get unfollowed() {
    return !this.followed;
  }
  /** Loaded, but so long ago that `load` has to catch up before they can be relied on. */
  get behind() {
    return (
      this.queueLoaded &&
      this.comparedAt !== null &&
      Date.now() - this.comparedAt > CANDIDATES_BEHIND_MS
    );
  }
  /** Whether the stored candidates have been read, so that an empty list means there are none. */
  get loaded() {
    return this.queueLoaded && !this.partial;
  }
  /** Whether `inQueue` holds every pending candidate. */
  get queueLoaded() {
    return this.store !== null && this.deferred === null;
  }
  /**
   * The pending candidates, among others: those that have left the queue while this tab followed it,
   * or every stored one once `load` has run.
   */
  inQueue(): Candidate[] {
    this.assertWritableNow();
    return this.items;
  }
  /** What the candidates missing from `inQueue` add up to; null when none is missing. */
  get settled(): SettledFacts | null {
    return this.settledRead;
  }
  private assertLoaded() {
    if (this.deferred || this.partial)
      throw new Error("The candidates have not been loaded. Call load() first.");
  }
  private assertWritableNow() {
    if (this.deferred) throw new Error("The candidates have not been loaded. Call load() first.");
  }

  override list() {
    this.assertLoaded();
    return super.list();
  }
  override editConfirmed(id: string, apply: (fresh: Candidate) => Candidate) {
    this.assertWritableNow();
    return super.editConfirmed(id, apply).then((doc) => {
      this.rereadAfterReturn(doc);
      return doc;
    });
  }
  add(c: Candidate) {
    this.assertWritableNow();
    this.items = [c, ...this.items];
    this.save(c);
  }
  update(id: string, patch: Partial<Candidate>) {
    this.assertWritableNow();
    // Among all of them a missing one is deleted. Here it may be one that was never read.
    if (this.partial && !this.items.some((c) => c.id === id))
      throw new Error(`The candidate ${id} is not at hand. Use editConfirmed().`);
    this.items = this.items.map((c) => (c.id === id ? { ...c, ...patch } : c));
    const doc = this.items.find((c) => c.id === id);
    if (doc) this.save(doc, (fresh) => ({ ...fresh, ...patch }));
    this.rereadAfterReturn(patch);
  }
  remove(id: string) {
    this.assertWritableNow();
    this.items = this.items.filter((c) => c.id !== id);
    this.drop(id);
  }
}
