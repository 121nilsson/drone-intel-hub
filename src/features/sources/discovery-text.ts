import type { CandidateState, DiscoveryView } from "@/entities/source/discovery-view";

export const CANDIDATE_LABEL: Record<CandidateState, string> = {
  meets_bar: "meets the bar",
  on_probation: "on probation",
  confirmed: "confirmed",
  withdrawn: "withdrawn",
  removed: "removed",
  declined: "turned down",
  blocked: "blocked",
  below_bar: "below the bar",
};

/**
 * What is not listed until asked for, as a number: "57 others: 40 below the bar, 17 blocked". The
 * server sends the first of a long list, so its parts are named only when all of them are here.
 */
export function restText({ rows, total }: Pick<DiscoveryView, "rows" | "total">): string {
  const others = rows.filter((r) => !r.headline);
  const n = total - (rows.length - others.length);
  if (!n) return "";
  const word = n === 1 ? "other" : "others";
  if (total > rows.length) return `${n} ${word}, not above the bar or already decided`;
  const parts = new Map<string, number>();
  for (const r of others)
    parts.set(CANDIDATE_LABEL[r.state], (parts.get(CANDIDATE_LABEL[r.state]) ?? 0) + 1);
  return `${n} ${word}: ${[...parts].map(([label, count]) => `${count} ${label}`).join(", ")}`;
}
