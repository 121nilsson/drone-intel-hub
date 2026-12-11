import { foldHintEvents, type HintEvent } from "@/entities/dispatch/relevance-sample";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { setLearnedHints } from "@/shared/infra/ingest/ingest-relevance";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * The relevance gate's learned terms. The ledger is their only store: `relevance_hint_learned`
 * puts a term in, `relevance_hint_withdrawn` (the system's own, or an analyst's remove) takes it
 * out and bars it for good (entities/dispatch/relevance-sample.ts `foldHintEvents`). No table.
 *
 * The gate reads a snapshot synchronously (ingest-relevance.ts), refreshed here at most every TTL,
 * the way the rule registry is: a failed read keeps the last good list, so ingest never stops for
 * a database outage. With the switch off the list is emptied, so the gate is as it was written.
 */
const TTL_MS = 60_000;
let lastChecked = 0;

type Loader = () => Promise<HintEvent[]>;

const ledgerLoader: Loader = async () =>
  (
    await serverServices().ledger.byActions(
      ["relevance_hint_learned", "relevance_hint_withdrawn"],
      2000,
    )
  ).map((e) => ({ action: e.action, targetId: e.targetId, at: e.at }));

/** The learned and barred terms as the ledger has them now. Throws on a storage failure. */
export async function readHintState(loader: Loader = ledgerLoader) {
  return foldHintEvents(await loader());
}

/** Refresh the gate's snapshot. Never throws. */
export async function refreshLearnedHints(
  opts: { force?: boolean; loader?: Loader } = {},
): Promise<void> {
  if (!autonomySwitchEnabled("relevance_recovery")) {
    setLearnedHints([]);
    return;
  }
  const now = Date.now();
  if (!opts.force && now - lastChecked < TTL_MS) return;
  lastChecked = now;
  try {
    setLearnedHints((await readHintState(opts.loader)).active);
  } catch (err) {
    console.warn("[relevance-hints] refresh failed, keeping the last list:", err);
  }
}

/** Test hook: forget the refresh time so the next call reads again. */
export function resetRelevanceHints() {
  lastChecked = 0;
  setLearnedHints([]);
}
