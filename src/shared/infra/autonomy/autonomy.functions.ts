import { createServerFn } from "@tanstack/react-start";
import type {
  AutonomyEvent,
  VerificationCoverageCounts,
  VerificationRunRecord,
} from "@/shared/contracts/verification";
import type { LedgerFacets, LedgerPage } from "@/shared/contracts/ledger-repo";
import {
  listAutonomyEvents,
  readLedgerCounts,
  readLedgerFacets,
  readLedgerPage,
  recordVerificationRunEvent,
} from "./ledger.server";
import { checkLedgerCounts, checkLedgerFacets, checkLedgerPage } from "./ledger-query";

/**
 * Browser bridge to the autonomy ledger. The verification itself runs against whichever store the
 * catalogue is attached to (browser or server), so these functions only read and append the
 * decision log - never the catalogue.
 */

const count = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
};

const counts = (v: unknown): VerificationCoverageCounts => {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  return {
    verified: count(o["verified"]),
    uncertain: count(o["uncertain"]),
    rejected: count(o["rejected"]),
    unverified: count(o["unverified"]),
  };
};

/** Accept only the counts a run reports; anything else is a caller bug, not data. */
const checkRun = (d: unknown): VerificationRunRecord => {
  if (!d || typeof d !== "object") throw new Error("Invalid verification summary");
  const s = d as Record<string, unknown>;
  return {
    at: typeof s["at"] === "string" ? s["at"].slice(0, 40) : new Date().toISOString(),
    verifierVersion:
      typeof s["verifierVersion"] === "string" ? s["verifierVersion"].slice(0, 40) : "unknown",
    checked: count(s["checked"]),
    changed: count(s["changed"]),
    missingText: count(s["missingText"]),
    before: counts(s["before"]),
    after: counts(s["after"]),
  };
};

export const fetchAutonomyEvents = createServerFn({ method: "GET" }).handler(
  async (): Promise<AutonomyEvent[]> => await listAutonomyEvents(300),
);

/** One page of the whole ledger, newest first. A storage failure reaches the caller. */
export const fetchLedgerPage = createServerFn({ method: "GET" })
  .validator(checkLedgerPage)
  .handler(async ({ data }): Promise<LedgerPage> => await readLedgerPage(data));

/** True totals per kind over the whole table, narrowed as the rows are. */
export const fetchLedgerCounts = createServerFn({ method: "GET" })
  .validator(checkLedgerCounts)
  .handler(async ({ data }): Promise<Record<string, number>> => {
    const { target, ...narrow } = data;
    return await readLedgerCounts(target, undefined, narrow);
  });

/** What the ledger can be narrowed to, and how many runs a day changed nothing. */
export const fetchLedgerFacets = createServerFn({ method: "GET" })
  .validator(checkLedgerFacets)
  .handler(
    async ({ data }): Promise<LedgerFacets | null> =>
      await readLedgerFacets(data.timeZone, data.target),
  );

/** The owner's undo of a merged report, reachable from its Ledger row, by that row's target. */
export const undoMergedReport = createServerFn({ method: "POST" })
  .validator((d: { targetId: string }) => {
    if (!d || typeof d.targetId !== "string" || !/^[^/]+\/[^/]+$/.test(d.targetId))
      throw new Error("targetId must name an entry and a reading");
    return { targetId: d.targetId.slice(0, 200) };
  })
  .handler(async ({ data }): Promise<{ withdrawn: boolean; reason: string }> => {
    const { takeBackMerge } = await import("./catalog-decisions.server");
    return await takeBackMerge(data.targetId);
  });

export const recordVerificationRun = createServerFn({ method: "POST" })
  .validator(checkRun)
  .handler(async ({ data }) => {
    await recordVerificationRunEvent(data);
    return { ok: true };
  });
