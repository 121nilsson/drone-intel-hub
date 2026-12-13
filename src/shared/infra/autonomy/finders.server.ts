import type { AutonomyEvent, AutonomyEventKind } from "@/shared/contracts/verification";
import { serverServices } from "@/shared/infra/server-services.server";
import { APPLIED_KINDS, finderReport, WITHDRAWAL_KINDS, type FinderReport } from "./finders";

/** Decisions read per kind; a busier kind is reported as cut at this. */
const PER_KIND = 3000;
const WITHDRAWALS = 10_000;
export const FINDER_WINDOW_DAYS = 30;

/** Who found the errors in the last 30 days' autonomous decisions. Read-only. */
export async function readFinderReport(now = new Date()): Promise<FinderReport> {
  const ledger = serverServices().ledger;
  const applied = new Map<AutonomyEventKind, { events: AutonomyEvent[]; truncated: boolean }>();
  for (const kind of APPLIED_KINDS) {
    const events = await ledger.byActions([kind], PER_KIND);
    applied.set(kind, { events, truncated: events.length >= PER_KIND });
  }
  const withdrawals = await ledger.byActions(WITHDRAWAL_KINDS, WITHDRAWALS);
  return finderReport({ now, windowDays: FINDER_WINDOW_DAYS, applied, withdrawals });
}
