import { dispatchId } from "@/shared/infra/ingest/collect";

/**
 * `FetchOptions.storedIds` for one source: which of a page's links the archive holds. `held` answers
 * with the dispatch ids that are stored.
 *
 * A failed lookup is the database's fault, and the fetch must not book it as the source's: that would
 * count towards pausing it. The answer is then "none", which costs at most a few follows twice.
 */
export function storedIdsOf(
  sourceId: string,
  held: (dispatchIds: string[]) => Promise<Iterable<string>>,
): (ids: string[]) => Promise<ReadonlySet<string>> {
  return async (ids) => {
    try {
      const stored = new Set(await held(ids.map((id) => dispatchId(sourceId, id))));
      return new Set(ids.filter((id) => stored.has(dispatchId(sourceId, id))));
    } catch (e) {
      console.error("[sources] could not read which links are stored", e);
      return new Set();
    }
  };
}
