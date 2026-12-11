import {
  IRRELEVANT_TEXT_DAYS,
  MAX_EXPIRE_PER_RUN,
  expiredIrrelevant,
} from "@/entities/dispatch/relevance-sample";
import type { DispatchRepository } from "@/shared/contracts/repository";
import type { IrrelevantTextRetention } from "@/shared/contracts/verification-repo";

/**
 * Empties the text of irrelevant posts kept longer than IRRELEVANT_TEXT_DAYS, back to the stub that
 * dedupe has always relied on (contentHash, url and id stay). Bounded per run, oldest first. Runs
 * with every sync, whatever the relevance-recovery switch says: the switch decides whether the text
 * is read, not whether it is kept for ever.
 *
 * This is the in-window path: it only sees the repository's cached newest posts, so it is for
 * backends without SQL. With SQL use `expireIrrelevantTextInStore`, which reaches every row.
 */
export function expireIrrelevantText(
  dispatches: Pick<DispatchRepository, "list" | "update">,
  now = Date.now(),
): number {
  const expired = expiredIrrelevant(dispatches.list(), now);
  // The images go with the text: nothing then refers to the stored bytes and the sweep takes them.
  for (const d of expired)
    dispatches.update(d.id, { text: "", media: undefined, imageText: undefined });
  return expired.length;
}

/** The whole-table path: the store empties the rows itself and moves each row's revision. */
export function expireIrrelevantTextInStore(
  store: IrrelevantTextRetention,
  now = Date.now(),
): Promise<number> {
  const before = new Date(now - IRRELEVANT_TEXT_DAYS * 86_400_000).toISOString();
  return store.emptyExpiredIrrelevantText(before, MAX_EXPIRE_PER_RUN);
}
