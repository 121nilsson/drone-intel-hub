import type { Candidate } from "@/entities/drone/types";
import type { CandidateRepository } from "@/shared/contracts/repository";
import type { DocumentStore } from "@/shared/contracts/store";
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
  /** When the cache last matched the store. Null after a direct `attach`, which never falls behind. */
  private comparedAt: number | null = null;

  /**
   * Take the store without reading it. The collection holds every reading ever made (22,690 of
   * them, 132 MB as sent, on 2026-12-23), and a page load that fetched it before showing anything
   * spent most of its time on documents only the queue, an evaluation, a removal and the Sources
   * page's own queue run look at.
   *
   * From then until `load` has run every method that reads or writes them throws: an empty answer would read
   * as "no analyst has rejected this name", and a write would not reach the store.
   */
  attachLater(store: DocumentStore) {
    this.deferred = store;
    this.loading = null;
  }
  override async attach(store: DocumentStore) {
    await super.attach(store);
    this.comparedAt = store === this.deferred ? Date.now() : null;
    this.deferred = null;
    // The base class says nothing when it seeds an empty collection, but `loaded` has changed.
    this.emit();
  }
  /**
   * Read the deferred collection once, and later what changed in it while no page followed it. A
   * failed read is thrown and can be tried again.
   */
  load(): Promise<void> {
    if (this.loaded && !this.behind) return Promise.resolve();
    if (!this.loaded && !this.deferred)
      return Promise.reject(new Error("The storage is not open yet."));
    this.loading ??= (this.deferred ? this.attach(this.deferred) : this.catchUp()).finally(() => {
      this.loading = null;
    });
    return this.loading;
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
  override async reload(apply: () => boolean = () => true) {
    const wasBehind = this.behind;
    await super.reload(() => {
      if (!apply()) return false;
      if (this.comparedAt !== null) this.comparedAt = Date.now();
      return true;
    });
    // The base class says nothing when no document changed, but `behind` has.
    if (wasBehind && !this.behind) this.emit();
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
      this.loaded && this.comparedAt !== null && Date.now() - this.comparedAt > CANDIDATES_BEHIND_MS
    );
  }
  /** Whether the stored candidates have been read, so that an empty list means there are none. */
  get loaded() {
    return this.store !== null && this.deferred === null;
  }
  private assertLoaded() {
    if (this.deferred) throw new Error("The candidates have not been loaded. Call load() first.");
  }

  override list() {
    this.assertLoaded();
    return super.list();
  }
  override editConfirmed(id: string, apply: (fresh: Candidate) => Candidate) {
    this.assertLoaded();
    return super.editConfirmed(id, apply);
  }
  add(c: Candidate) {
    this.assertLoaded();
    this.items = [c, ...this.items];
    this.save(c);
  }
  update(id: string, patch: Partial<Candidate>) {
    this.assertLoaded();
    this.items = this.items.map((c) => (c.id === id ? { ...c, ...patch } : c));
    const doc = this.items.find((c) => c.id === id);
    if (doc) this.save(doc, (fresh) => ({ ...fresh, ...patch }));
  }
  remove(id: string) {
    this.assertLoaded();
    this.items = this.items.filter((c) => c.id !== id);
    this.drop(id);
  }
}
