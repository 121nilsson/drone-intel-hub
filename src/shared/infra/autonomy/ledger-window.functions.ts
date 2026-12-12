import { createServerFn } from "@tanstack/react-start";
import { checkLedgerWindow } from "./ledger-query";

export type LedgerWindowCounts =
  { status: "no_db" } | { status: "ok"; counts: Record<string, number> };

/**
 * What the system decided on its own since a time, as a count per event kind. The Briefing reads
 * it; with no SQL database there is no ledger and the answer says so instead of reading as zero.
 * A storage failure is thrown, so the page can say the row is missing.
 */
export const fetchLedgerWindowCounts = createServerFn({ method: "GET" })
  .validator(checkLedgerWindow)
  .handler(async ({ data }): Promise<LedgerWindowCounts> => {
    const { serverServices } = await import("@/shared/infra/server-services.server");
    if (!serverServices().backend.capabilities.sql) return { status: "no_db" };
    const { readLedgerCounts } = await import("./ledger.server");
    return { status: "ok", counts: await readLedgerCounts(undefined, data.since) };
  });
