import type { BriefingSummaryStored } from "@/shared/contracts/briefing-summary";

/**
 * The summary a browser wrote for itself, where there is no database to keep a shared one in.
 * Reused for this long, so that opening the page does not write one each time.
 */
export const BRIEFING_SUMMARY_TTL_MS = 12 * 60 * 60 * 1000;

const STORAGE_KEY = "dti.briefing.summary.v1";

export function readBriefingSummaryCache(now = Date.now()): BriefingSummaryStored | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BriefingSummaryStored;
    if (typeof parsed.summary !== "string" || typeof parsed.generatedAt !== "number") return null;
    if (now - parsed.generatedAt > BRIEFING_SUMMARY_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeBriefingSummaryCache(entry: BriefingSummaryStored) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(entry));
}
