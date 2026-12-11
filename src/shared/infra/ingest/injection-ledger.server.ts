import type { DispatchRepository } from "@/shared/contracts/repository";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";

/** One run writes at most this many; the rest wait for the next sync, so a flood of flagged posts cannot flood the ledger. */
export const MAX_INJECTION_EVENTS_PER_RUN = 50;

/**
 * The ledger event for each post flagged as instruction-like text (`injection_suspected`), once
 * per post: the flag carries `logged` once its event is written, so re-analysing the post, or
 * reading it in the browser's own queue run, adds none. It records and changes nothing else: the
 * post is analysed and shown as usual (entities/dispatch/injection-scan.ts), and an analyst clears
 * the flag in the feed.
 */
export async function recordInjectionSuspects(dispatches: DispatchRepository): Promise<number> {
  const due = dispatches
    .list()
    .filter((d) => d.injectionSuspect && !d.injectionSuspect.logged)
    .slice(0, MAX_INJECTION_EVENTS_PER_RUN);
  let written = 0;
  for (const d of due) {
    const flag = d.injectionSuspect!;
    const id = await recordAutonomyEvent({
      action: "injection_suspected",
      actor: "injection-scan",
      actorKind: "heuristic",
      targetCollection: "dispatches",
      targetId: d.id,
      category: d.sourceId,
      verdict: "flagged",
      reason: `instruction-like text in a post from ${d.sourceName}: ${flag.patterns.slice(0, 5).join("; ")}`,
      checks: { patterns: flag.patterns, at: flag.at },
      reversible: false,
    });
    if (!id) continue;
    dispatches.update(d.id, { injectionSuspect: { ...flag, logged: true } });
    written++;
  }
  return written;
}
