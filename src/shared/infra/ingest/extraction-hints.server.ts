import {
  foldHints,
  hintPhase,
  hintsFor,
  type HintEvent,
  type HintEventKind,
  type HintInstance,
  type HintsForPost,
} from "@/entities/drone/extraction-hints";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * The extraction hints as the ledger has them. The ledger is their only store, the way it is for
 * the relevance gate's learned terms (relevance-hints.server.ts): `extraction_hint_trial_started`
 * puts a hint on trial, `extraction_hint_applied` applies it and `extraction_hint_unapplied`
 * takes it back (entities/drone/extraction-hints.ts `foldHints`). No table.
 */

export const HINT_EVENT_KINDS: readonly HintEventKind[] = [
  "extraction_hint_trial_started",
  "extraction_hint_applied",
  "extraction_hint_unapplied",
];
const EVENTS_READ = 2000;

/** The hint instances, from their events. Throws on a storage failure. */
export async function readHintInstances(): Promise<HintInstance[]> {
  const events = await serverServices().ledger.byActions([...HINT_EVENT_KINDS], EVENTS_READ);
  return foldHints(
    events.map((e): HintEvent => {
      const pipeline = (e.after as { pipeline?: unknown } | undefined)?.pipeline;
      return {
        action: e.action as HintEventKind,
        targetId: e.targetId,
        at: e.at,
        ...(typeof pipeline === "string" ? { pipeline } : {}),
      };
    }),
  );
}

/**
 * What the server's extractors ask for each post: its hints and its stamp. Undefined with the
 * switch off, without a database, or when the ledger cannot be read: the extractor then sends
 * the prompt as it was written and stamps nothing, so an unread post is in neither arm. The
 * instances are read once, when the sync builds its extractors.
 */
export async function extractionHintProvider(
  opts: { probe?: boolean } = {},
): Promise<((raw: string) => HintsForPost | undefined) | undefined> {
  if (!autonomySwitchEnabled("extraction_hints")) return undefined;
  if (!serverServices().backend.capabilities.sql) return undefined;
  try {
    const instances = await readHintInstances();
    return (raw) => hintsFor(instances, raw, Date.now(), opts);
  } catch (e) {
    console.warn("[extraction-hints] could not read the hints; extracting without them:", e);
    return undefined;
  }
}

/** When each hint in force was applied: the moments the probes are compared across. */
export async function appliedHintMoments(): Promise<string[]> {
  if (!autonomySwitchEnabled("extraction_hints")) return [];
  const now = Date.now();
  return (await readHintInstances())
    .filter((i) => hintPhase(i, now) === "applied")
    .map((i) => i.appliedAt!);
}
