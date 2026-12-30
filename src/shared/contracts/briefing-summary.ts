/** The job that writes the briefing's executive summary (contracts/scheduled-tasks.ts). */
export const BRIEFING_SUMMARY_TASK = "briefing:summary";
/** When it runs, for the page's text. A test holds it to the job's cron. */
export const BRIEFING_SUMMARY_TIME = "04:00 UTC";

export interface BriefingSummaryStored {
  summary: string;
  /** When it was written, epoch ms. */
  generatedAt: number;
}

export type BriefingSummaryAnswer =
  /** No database to share a summary in: the browser writes its own. */
  | { status: "no_db" }
  | {
      status: "server";
      /** The last one written, whatever its age; null before the first. */
      stored: BriefingSummaryStored | null;
      /** False without an AI provider: the browser then writes its own with the local engine. */
      canWrite: boolean;
      /** Whether the job writes one each day, or only the page's button does. */
      daily: boolean;
    };

export function parseBriefingSummaryStored(raw: unknown): BriefingSummaryStored | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o["summary"] !== "string" || typeof o["generatedAt"] !== "number") return null;
  return { summary: o["summary"], generatedAt: o["generatedAt"] };
}
