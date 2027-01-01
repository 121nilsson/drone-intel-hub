import type { Subscribable } from "@/shared/contracts/repository";
import {
  DocumentConflictError,
  PermanentStoreError,
  type Collection,
  type CollectionMap,
  type DocumentStore,
  type GuardedDroneChange,
  type VersionedDoc,
} from "@/shared/contracts/store";
import { StorageProblems } from "./storage-problems";
import { WriteQueue } from "./write-queue";
import { canonicalJsonStringify } from "@/entities/drone/claim-fingerprint";

export type Replay<T> = (fresh: T) => T;

/**
 * Write-through cache: synchronous reads for the UI, async persistence to any DocumentStore.
 * Swapping storage = attaching a different store; features never change.
 */
export abstract class CachedRepository<C extends Collection> implements Subscribable {
  private fns = new Set<() => void>();
  private problems = new StorageProblems();
  private queue = new WriteQueue();
  protected store: DocumentStore | null = null;
  /** Revision of each document in `items`, as last read from or written to the store. */
  protected revs = new Map<string, number>();
  /**
   * The store's answer behind the cache, and the cache as it was made from it. The documents here are
   * as they were read, whatever has been edited in `items` since, so a reload can use them again.
   */
  private read: { loaded: VersionedDoc<CollectionMap[C]>[]; items: CollectionMap[C][] } | null =
    null;
  constructor(
    protected collection: C,
    protected items: CollectionMap[C][],
  ) {}
  subscribe(fn: () => void) {
    this.fns.add(fn);
    return () => {
      this.fns.delete(fn);
    };
  }
  /** Whether anything on the page follows this collection. */
  protected get followed() {
    return this.fns.size > 0;
  }
  protected emit() {
    this.fns.forEach((f) => f());
  }

  /** Refuse a document that must not be stored; the default accepts all. Called on every write path. */
  protected assertWritable(_doc: CollectionMap[C]): void {}

  /**
   * Failures the UI has to know about: a write the store refused, a conflict whose edit could
   * not be saved, or a delete that did not happen. Kept separate from `subscribe` because a
   * storage problem must survive the cache reload that follows it.
   */
  onStorageError(fn: (message: string) => void) {
    return this.problems.subscribe(fn);
  }

  /**
   * A failed write may have advanced a revision or may have landed despite the error. Reload the
   * stored truth so the cache does not keep showing an edit that was not saved; if even the
   * reload fails, the warning above is all the UI can trust.
   */
  private async recoverAfterFailure(message: string, cause: unknown) {
    this.problems.report(message, cause);
    try {
      await this.reload();
    } catch (e) {
      this.problems.report(`could not reload ${this.collection}`, e);
    }
  }

  /**
   * Waits before each retry of a write that failed for a reason other than a conflict: a dropped
   * connection or a server restart is gone in seconds, and without a retry the edit was lost until
   * the analyst made it again. Three retries, then the failure is reported as before. A subclass or
   * a test may shorten it; an empty list turns retrying off.
   */
  protected retryDelaysMs: readonly number[] = [500, 1500, 4000];

  /**
   * Run a store write, retrying a transient failure. A conflict is never retried here - it means
   * the stored copy moved, which `persist` resolves by reloading and replaying - and a write that is
   * retried must be safe to repeat: `put` carries its expected revision and `remove` is idempotent.
   */
  private async withRetry<T>(op: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await op();
      } catch (e) {
        const delay = this.retryDelaysMs[attempt];
        // A full browser store stays full: waiting only delays the message that says so.
        if (e instanceof DocumentConflictError || e instanceof PermanentStoreError) throw e;
        if (delay === undefined) throw e;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  /** Replace the cache with a store snapshot, revisions included. */
  protected adopt(loaded: VersionedDoc<CollectionMap[C]>[]) {
    this.items = loaded.map((entry) => entry.doc);
    this.revs = new Map(loaded.map((entry) => [entry.doc.id, entry.rev]));
  }

  protected take(loaded: VersionedDoc<CollectionMap[C]>[]) {
    this.adopt(loaded);
    this.read = { loaded, items: this.items };
    this.emit();
  }

  async attach(store: DocumentStore) {
    // Load and seed before switching the pointer: a failed attach must leave the repository on
    // its previous store, never half-attached to one that cannot read or write it.
    const loaded = await store.load(this.collection);
    if (loaded === null) {
      await store.seed(this.collection, this.items);
      this.store = store;
      this.revs = new Map(this.items.map((doc) => [doc.id, 0]));
      this.read = null;
    } else {
      this.store = store;
      this.take(loaded);
    }
  }

  /** The documents as the store last gave them, by id. */
  protected lastRead(): ReadonlyMap<string, VersionedDoc<CollectionMap[C]>> {
    return new Map(this.read?.loaded.map((entry) => [entry.doc.id, entry]));
  }

  /** What a reload reads. A store that can tell reads only what is not in `held` as it is stored. */
  protected readStored(
    store: DocumentStore,
    held: ReadonlyMap<string, VersionedDoc<CollectionMap[C]>>,
  ): Promise<VersionedDoc<CollectionMap[C]>[] | null> {
    return store.loadUpdated
      ? store.loadUpdated(this.collection, held)
      : store.load(this.collection);
  }

  /**
   * Re-read this collection. A null load is left as-is so a missing collection is not reseeded
   * the way attach() would. `apply` runs after the read so a caller can drop a snapshot that
   * went stale while the load was in flight. A store that can tell reads only what changed, and when
   * nothing did, neither here nor there, the cache is left alone and no page renders again.
   */
  async reload(apply: () => boolean = () => true) {
    if (!this.store) return;
    const loaded = await this.readStored(this.store, this.lastRead());
    if (!loaded || !apply()) return;
    const read = this.read;
    const same =
      read?.items === this.items &&
      read.loaded.length === loaded.length &&
      read.loaded.every((entry, i) => entry === loaded[i]);
    if (!same) this.take(loaded);
  }

  /**
   * Bring stored documents the capped window left out into the cache, so `has` and `list` can see
   * them. Documents already cached are left as they are (they may carry a pending local edit);
   * the rest are appended, since the window is ordered newest first and these are older. Returns
   * the number brought in.
   */
  async hydrate(ids: string[]): Promise<number> {
    const store = this.store;
    if (!store?.loadByIds) return 0;
    const have = new Set(this.items.map((x) => x.id));
    const missing = [...new Set(ids)].filter((id) => !have.has(id));
    if (!missing.length) return 0;
    const found = await store.loadByIds(this.collection, missing);
    // Collection lanes run in parallel: another hydrate may have landed while this one waited.
    const nowHave = new Set(this.items.map((x) => x.id));
    const fresh = found.filter((entry) => !nowHave.has(entry.doc.id));
    if (!fresh.length) return 0;
    this.items = [...this.items, ...fresh.map((entry) => entry.doc)];
    for (const entry of fresh) this.revs.set(entry.doc.id, entry.rev);
    this.emit();
    return fresh.length;
  }

  /**
   * Whether a write or delete is still on its way to the store. A reload then would put the stored
   * copy over an edit the store has not seen yet, so a background refresh waits (use-store-refresh).
   */
  get busy() {
    return this.queue.busy;
  }

  /** Wait until every queued write and delete for this repository has settled. */
  async flush() {
    await this.queue.flush();
  }

  private confirmedTask<T>(id: string, run: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      this.queue.enqueue(id, async () => resolve(await run()), reject);
    });
  }

  private async stored(id: string): Promise<VersionedDoc<CollectionMap[C]> | undefined> {
    const store = this.store;
    if (!store) {
      const doc = this.items.find((item) => item.id === id);
      return doc && { doc, rev: this.revs.get(id) ?? 0 };
    }
    if (store.loadById) return store.loadById(this.collection, id);
    const rows = store.loadByIds
      ? await store.loadByIds(this.collection, [id])
      : await store.load(this.collection);
    return rows?.find((row) => row.doc.id === id);
  }

  protected readConfirmed(id: string) {
    return this.confirmedTask(id, () => this.stored(id));
  }

  private publishConfirmed(
    id: string,
    previous: CollectionMap[C] | undefined,
    row?: VersionedDoc<CollectionMap[C]>,
  ) {
    // A newer optimistic edit already queued for this ID must still conflict and replay against
    // the stored revision. Advancing its base revision here would let it overwrite this edit.
    if (this.items.find((item) => item.id === id) !== previous) return;
    if (row) {
      this.items = previous
        ? this.items.map((item) => (item === previous ? row.doc : item))
        : [...this.items, row.doc];
      this.revs.set(id, row.rev);
    } else {
      this.items = this.items.filter((item) => item.id !== id);
      this.revs.delete(id);
    }
    this.emit();
  }

  protected editConfirmed(id: string, apply: Replay<CollectionMap[C]>) {
    return this.confirmedTask(id, async () => {
      const previous = this.items.find((item) => item.id === id);
      let current = await this.stored(id);
      for (let attempt = 0; current && attempt < 3; attempt++) {
        const doc = apply(current.doc);
        this.assertWritable(doc);
        if (doc === current.doc) {
          this.publishConfirmed(id, previous, current);
          return doc;
        }
        try {
          const base = current;
          const rev = this.store
            ? await this.withRetry(() => this.store!.put(this.collection, doc, base.rev, base.doc))
            : base.rev + 1;
          this.publishConfirmed(id, previous, { doc, rev });
          return doc;
        } catch (error) {
          current = await this.stored(id);
          if (current && canonicalJsonStringify(current.doc) === canonicalJsonStringify(doc)) {
            this.publishConfirmed(id, previous, current);
            return current.doc;
          }
          if (!(error instanceof DocumentConflictError)) throw error;
        }
      }
      throw new DocumentConflictError(this.collection, id);
    });
  }

  protected createConfirmed(doc: CollectionMap[C]) {
    this.assertWritable(doc);
    const { id } = doc;
    return this.confirmedTask(id, async () => {
      const previous = this.items.find((item) => item.id === id);
      try {
        const existing = await this.stored(id);
        if (existing) throw new DocumentConflictError(this.collection, id);
        const rev = this.store
          ? await this.withRetry(() => this.store!.put(this.collection, doc, null, null))
          : 0;
        this.publishConfirmed(id, previous, { doc, rev });
        return doc;
      } catch (error) {
        const committed = await this.stored(id);
        if (!committed || canonicalJsonStringify(committed.doc) !== canonicalJsonStringify(doc))
          throw error;
        this.publishConfirmed(id, previous, committed);
        return committed.doc;
      }
    });
  }

  protected changeGuarded(this: CachedRepository<"drones">, change: GuardedDroneChange) {
    const { current, prerequisite, replacement } = change;
    const { id } = current.doc;
    if (replacement) this.assertWritable(replacement);
    return this.confirmedTask(id, async () => {
      const store = this.store;
      if (!store?.guardedDroneChange)
        throw new PermanentStoreError("Storage cannot guard both catalog entries.");
      const previous = this.items.find((item) => item.id === id);
      try {
        const rev = await this.withRetry(() => store.guardedDroneChange!(change));
        this.publishConfirmed(
          id,
          previous,
          replacement && rev !== null ? { doc: replacement, rev } : undefined,
        );
      } catch (error) {
        // A lost acknowledgement can turn a committed write into a conflict on retry.
        // These reads only reconcile an outcome. They never authorize a follow-up write.
        const committed = await this.stored(id);
        const stillRequired = await this.stored(prerequisite.doc.id);
        if (
          !stillRequired ||
          stillRequired.rev !== prerequisite.rev ||
          canonicalJsonStringify(stillRequired.doc) !== canonicalJsonStringify(prerequisite.doc) ||
          canonicalJsonStringify(committed?.doc ?? null) !== canonicalJsonStringify(replacement)
        ) {
          throw error;
        }
        this.publishConfirmed(id, previous, committed);
      }
    });
  }

  /**
   * Persist a document the caller has already placed in `items`.
   *
   * `replay` is what makes a conflict recoverable: after another writer changes the stored
   * copy, it receives the fresh document and returns the change applied to it. Callers that
   * cannot reapply their edit should omit it - the cache is then reloaded, so the user sees
   * the stored truth rather than an edit that was silently thrown away.
   */
  protected save(doc: CollectionMap[C], replay?: Replay<CollectionMap[C]>) {
    this.assertWritable(doc);
    this.emit();
    const store = this.store;
    if (!store) return;
    this.track(store, doc, replay);
  }

  private track(store: DocumentStore, doc: CollectionMap[C], replay?: Replay<CollectionMap[C]>) {
    this.queue.enqueue(
      doc.id,
      () => this.persist(store, doc, replay),
      (e) => this.problems.report(`could not save ${this.collection}`, e),
    );
  }

  /**
   * Conflict loop for one write: the revision this cache last saw is sent as `expectedRev`. On a
   * conflict the cache is reloaded and `replay` reapplies the edit to the fresh copy, up to three
   * attempts; without a replay (or without the document after reload) the edit is reported as
   * lost and the stored copy stays.
   */
  private async persist(
    store: DocumentStore,
    doc: CollectionMap[C],
    replay?: Replay<CollectionMap[C]>,
  ) {
    let candidate = doc;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        // The revision is read per call: a retry after a dropped connection must not reuse one the
        // first attempt's reload has since replaced.
        const rev = await this.withRetry(() =>
          store.put(this.collection, candidate, this.revs.get(candidate.id) ?? null),
        );
        this.revs.set(candidate.id, rev);
        return;
      } catch (e) {
        if (!(e instanceof DocumentConflictError)) {
          await this.recoverAfterFailure(`could not save ${this.collection}/${candidate.id}`, e);
          return;
        }
        await this.reload();
        const fresh = this.items.find((x) => x.id === candidate.id);
        // A retry whose first attempt had landed (the reply was lost) conflicts with its own write.
        // The stored copy is then the edit: nothing was lost, so nothing is reported.
        if (fresh && JSON.stringify(fresh) === JSON.stringify(candidate)) return;
        if (!replay || !fresh) {
          this.problems.report(
            `${this.collection}/${candidate.id} changed in another session; your edit was reloaded, not saved`,
          );
          return;
        }
        candidate = replay(fresh);
        // Only replace the optimistic copy if it is still the one this write was based on; a
        // newer local edit belongs to the next write in the chain.
        const current = this.items.find((x) => x.id === candidate.id);
        if (current === doc || current === fresh) {
          this.items = this.items.map((x) => (x.id === candidate.id ? candidate : x));
          this.emit();
        }
      }
    }
    this.problems.report(
      `${this.collection}/${doc.id} kept changing in other sessions; the stored copy was reloaded`,
    );
    await this.reload();
  }

  protected drop(id: string) {
    this.emit();
    const store = this.store;
    if (!store) {
      this.revs.delete(id);
      return;
    }
    this.queue.enqueue(
      id,
      async () => {
        await this.withRetry(() => store.remove(this.collection, id));
        // Keep the revision until the delete has actually run: a save queued before this drop
        // still has to update the existing document, and a save queued after it must insert.
        this.revs.delete(id);
      },
      (e) => this.recoverAfterFailure(`could not delete ${this.collection}/${id}`, e),
    );
  }

  list() {
    return this.items;
  }
}
