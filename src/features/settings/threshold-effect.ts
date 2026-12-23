import type { AIProviderSettings } from "@/shared/contracts/ai";
import type { ReadingCounts } from "@/shared/contracts/store";

/** What each extraction threshold does, and how many of the stored readings it takes. Pure. */

export type ThresholdKey = keyof Pick<
  AIProviderSettings,
  "autoDiscardThreshold" | "escalationThreshold" | "autoMergeThreshold" | "autoPromoteThreshold"
>;

export const THRESHOLDS: { key: ThresholdKey; label: string; does: string }[] = [
  {
    key: "autoDiscardThreshold",
    label: "Auto-discard below",
    does: "Under it, a post is dropped",
  },
  {
    key: "escalationThreshold",
    label: "Escalate below",
    does: "Under it, tier 2 reads the post again before anything is decided",
  },
  {
    key: "autoMergeThreshold",
    label: "Auto-merge from",
    does: "From it, a post that matches a catalogued system merges into it",
  },
  {
    key: "autoPromoteThreshold",
    label: "Auto-promote from",
    does: "From it, a post with a name no system has becomes a new system",
  },
];

const n = (x: number) => x.toLocaleString("en-US");

/** A share with the count behind it, never "0%" for a small number that is not nought. */
function share(part: number, of: number, what: string): string {
  const p = (part / of) * 100;
  const rounded = part > 0 && p < 1 ? "under 1%" : `${Math.round(p)}%`;
  return `${rounded} of the ${n(of)} ${what}`;
}

/** The effect of one threshold in words, on the readings stored now. */
export function effectOf(key: ThresholdKey, at: number, c: ReadingCounts): string {
  const base = { autoMergeThreshold: c.matched, autoPromoteThreshold: c.unmatched };
  if (!(key in base ? base[key as keyof typeof base] : c.total)) return "No stored reading yet";
  switch (key) {
    case "autoDiscardThreshold":
      return `At ${at}, ${share(c.discarded, c.total, "stored readings")} are dropped`;
    case "escalationThreshold":
      return `At ${at}, ${share(c.escalated, c.total, "stored readings")} are under it after the last reading`;
    case "autoMergeThreshold":
      return `At ${at}, ${share(c.merged, c.matched, "that match a system")} merge automatically`;
    case "autoPromoteThreshold":
      return `At ${at}, ${share(c.promoted, c.unmatched, "with a name no system has")} may become a new system`;
  }
}
