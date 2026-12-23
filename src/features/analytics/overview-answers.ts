import { chart, sum, type Chart, type Point } from "@/entities/analytics/charts";
import { asSeries } from "@/entities/analytics/statistics";
import { pct } from "@/shared/ui/format";

export interface Answer {
  question: string;
  /** What the chart comes to, in a sentence; says so when there is nothing to answer from. */
  answer: string;
  chart: Chart | undefined;
}

const count = (n: number) => n.toLocaleString("en-US");
const noun = (n: number, one: string) => `${count(n)} ${one}${n === 1 ? "" : "s"}`;

/**
 * Share of job runs that failed or were cut off, per period. A period with runs and none of those
 * is 0, not a gap.
 */
export function unfinishedShare(activity: Chart): Chart {
  const by = new Map(asSeries(activity.points));
  const lost = new Map<string, number>();
  for (const name of ["Failed jobs", "Interrupted jobs"])
    for (const p of by.get(name) ?? []) lost.set(p.label, (lost.get(p.label) ?? 0) + p.value);
  return chart(
    -2,
    "Job runs that did not finish",
    "line",
    "%",
    "Failed or interrupted / job runs per period, skipped ones included · an interrupted run was cut off, as by a restart",
    (by.get("Jobs") ?? []).map((p): Point => ({
      label: p.label,
      value: (100 * (lost.get(p.label) ?? 0)) / p.value,
      n: p.value,
    })),
    true,
  );
}

const total = (points: readonly Point[]) => sum(points.map((p) => p.value));
const latest = (points: readonly Point[]) =>
  points.reduce<Point | undefined>((a, p) => (!a || p.label > a.label ? p : a), undefined);

/** The overview's four questions, each with one chart and what it says over the chosen range. */
export function overviewAnswers(charts: readonly Chart[]): Answer[] {
  const of = (id: number) => charts.find((c) => c.id === id);
  const activity = of(0);
  const series = new Map(asSeries(activity?.points ?? []));
  const [volume, claims, f1] = [of(2), of(25), of(66)];

  const posts = total(volume?.points ?? []);
  const copies = total(series.get("Duplicates") ?? []);
  const run = latest(claims?.points ?? []);
  const states = (claims?.points ?? []).filter((p) => p.label === run?.label);
  const verified = states.find((p) => p.series === "verified")?.value ?? 0;
  const score = latest(f1?.points ?? []);
  const jobs = total(series.get("Jobs") ?? []);
  const failed = total(series.get("Failed jobs") ?? []);
  const interrupted = total(series.get("Interrupted jobs") ?? []);

  return [
    {
      question: "Is it collecting?",
      answer: posts
        ? `${noun(posts, "post")} collected, ${pct(copies / posts)} of them copies of another.`
        : "No post collected in this range.",
      chart: volume,
    },
    {
      question: "Does it become knowledge?",
      answer: run
        ? `${count(verified)} of ${noun(total(states), "claim")} verified after the last run, ${run.label.slice(0, 10)}.`
        : "No verification run recorded in this range.",
      chart: claims,
    },
    {
      question: "Is it right?",
      answer: score
        ? `The rule-based reader scored F1 ${(score.value / 100).toFixed(2)} on ${score.label.slice(0, 10)}, from ${noun(score.n ?? 0, "report")}. It says nothing about the AI readers.`
        : "No evaluation stored in this range.",
      chart: f1,
    },
    {
      question: "Does it run?",
      answer: jobs
        ? `${noun(jobs, "job run")}, ${count(failed)} failed and ${count(interrupted)} were interrupted.`
        : "No job run recorded in this range.",
      chart: activity && unfinishedShare(activity),
    },
  ];
}
