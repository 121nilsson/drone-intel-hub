import { f1Bound, type ScoreCounts } from "@/entities/drone/wilson";
import type { RecallReport } from "@/entities/drone/recall";
import { pct } from "@/shared/ui/format";

/** "0.42, between 0.34 and 0.49, from 161 figures", or the bare score when its counts were not kept. */
export function scoreWords(f1: number, counts: ScoreCounts | undefined): string {
  const b = counts && f1Bound(counts);
  if (!b) return `${f1.toFixed(2)}, number of figures not stored`;
  return `${f1.toFixed(2)}, between ${b.lower.toFixed(2)} and ${b.upper.toFixed(2)}, from ${b.cases} figure${b.cases === 1 ? "" : "s"}`;
}

/**
 * The page's latest result in one sentence. A part that has not been measured is left out, never
 * said as zero; undefined when neither has.
 */
export function latestResult(
  recall: Pick<RecallReport, "overall"> | null,
  score: { f1: number; counts?: ScoreCounts; generatedAt: string } | undefined,
): string | undefined {
  const parts: string[] = [];
  const r = recall?.overall.recall;
  if (r && r.ratio !== null)
    parts.push(
      `the system has found ${r.num} of the ${r.den} systems on the reference list itself (${pct(r.ratio)})`,
    );
  if (score)
    parts.push(
      `the rule-based reader scored F1 ${scoreWords(score.f1, score.counts)}, on ${score.generatedAt.slice(0, 10)}`,
    );
  if (!parts.length) return undefined;
  const text = parts.join(", and ");
  return `${text[0]!.toUpperCase()}${text.slice(1)}.`;
}
