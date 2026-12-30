import { createServerFn } from "@tanstack/react-start";
import type {
  BriefingSummaryAnswer,
  BriefingSummaryStored,
} from "@/shared/contracts/briefing-summary";

/** The stored summary. Reads only: opening the page never writes one. */
export const fetchBriefingSummary = createServerFn({ method: "GET" }).handler(
  async (): Promise<BriefingSummaryAnswer> => {
    const { briefingSummaryAnswer } = await import("@/shared/infra/briefing-summary.server");
    return await briefingSummaryAnswer();
  },
);

/** The page's button: writes a new summary now, for everyone. */
export const regenerateBriefingSummary = createServerFn({ method: "POST" }).handler(
  async (): Promise<BriefingSummaryStored> => {
    const { serverServices } = await import("@/shared/infra/server-services.server");
    if (!serverServices().backend.capabilities.sql) throw new Error("no database configured");
    const { writeSharedBriefingSummary } = await import("@/shared/infra/briefing-summary.server");
    return await writeSharedBriefingSummary();
  },
);
