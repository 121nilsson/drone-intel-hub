import { chart, groups, point, ratio, safeLabel, sum, wilson } from "@/entities/analytics/charts";
import type { Probe } from "@/shared/contracts/analytics";
import type { VerifierControlsStatus } from "@/shared/contracts/verification";
import type { EvalReport } from "../evaluation/evaluation-types";
import { gradedAlike } from "../evaluation/probe-grade";
export function pairedChecks(probes: Probe[]) {
  const versions = groups(
    [...probes].sort((a, b) => a.at - b.at),
    (p) => p.version,
  ).sort((a, b) => a[1].at(-1)!.at - b[1].at(-1)!.at);
  const [older, newer] = versions.slice(-2);
  if (!older || !newer)
    return { points: [], basis: "Needs the same graded checks on two pipeline versions" };
  const a = new Map(older[1].map((p) => [p.digest, p])),
    b = new Map(newer[1].map((p) => [p.digest, p]));
  const matched = [...b.values()].filter((p) => a.has(p.digest));
  const points = groups(matched, (p) => p.family).map(([k, g]) =>
    point(k, ratio(g.filter((p) => p.result === "ok").length, g.length), "", {
      x: ratio(g.filter((p) => a.get(p.digest)!.result === "ok").length, g.length),
      n: g.length,
    }),
  );
  return {
    points,
    basis:
      safeLabel(older[0]) +
      " → " +
      safeLabel(newer[0]) +
      " · latest outcome per immutable check · " +
      matched.length +
      " paired of " +
      a.size +
      " and " +
      b.size,
  };
}
/** The rule-based reader's F1 per stored evaluation: on the Evaluation section and the overview. */
export const f1Chart = (
  runs: readonly Pick<EvalReport, "generatedAt" | "summary" | "totalItems">[],
) =>
  chart(
    66,
    "F1 over time",
    "line",
    "%",
    "Retained sampled evaluations · sample composition may vary",
    runs.map((r) => point(r.generatedAt, 100 * r.summary.f1, "", { n: r.totalItems })),
    true,
  );

export function evaluation(runs: EvalReport[], stored: Probe[], controls: VerifierControlsStatus) {
  // Versions are set beside each other here, so only checks graded by the rules in force.
  const probes = stored.filter((p) => gradedAlike({ checkDigest: p.digest }));
  const last = runs.at(-1),
    entries = Object.entries(last?.perKey ?? {}).filter(([, v]) => v.tp + v.fp + v.fn > 0);
  const scored = probes.filter((p) => p.score !== null && p.score >= 0 && p.score <= 1);
  const { summary, wrongSystem, trueControls } = controls;
  const paired = pairedChecks(probes);
  const matrix = groups(probes, (p) => p.version).flatMap(([s, list]) =>
    groups(list, (p) => p.family).map(([f, g]) =>
      point(s, ratio(g.filter((t) => t.result === "ok").length, g.length), f, { n: g.length }),
    ),
  );
  return [
    chart(
      65,
      "Precision and recall",
      "scatter",
      "precision %",
      "X recall · bubble size reference count · latest evaluation in window",
      entries.map(([k, v]) =>
        point(k, ratio(v.tp, v.tp + v.fp), "", { x: ratio(v.tp, v.tp + v.fn), n: v.tp + v.fn }),
      ),
    ),
    f1Chart(runs),
    chart(
      67,
      "Error composition",
      "stack",
      "figures",
      "Latest evaluation in window",
      entries.flatMap(([k, v]) =>
        (["tp", "fp", "fn"] as const).map((f) => point(k, v[f], f.toUpperCase())),
      ),
    ),
    chart(
      68,
      "Regression matrix",
      "matrix",
      "%",
      "Known-answer pass share by family and pipeline version · rotating non-seed checks · graded by the rules in force",
      matrix,
    ),
    chart(
      69,
      "Test coverage",
      "tree",
      "posts",
      "Latest evaluation by platform",
      Object.entries(last?.stratification.platform ?? {}).map(([k, n]) => point(k, n)),
    ),
    chart(
      70,
      "Confidence calibration",
      "scatter",
      "correct %",
      "X mean extraction confidence score in decile · Y identity pass rate · graded single-candidate probes with one identity check",
      groups(scored, (p) => String(Math.min(9, Math.floor(p.score! * 10)))).map(([k, g]) =>
        point(
          k + "0–" + (Number(k) + 1) + "0%",
          ratio(g.filter((v) => v.result === "ok").length, g.length),
          "",
          { n: g.length, x: (100 * sum(g.map((p) => p.score!))) / g.length },
        ),
      ),
    ),
    chart(
      71,
      "Control errors",
      "interval",
      "%",
      `Current errors among decided controls · two-sided 95% Wilson intervals · ${summary.uncertain + wrongSystem.uncertain + trueControls.missed} undecided excluded`,
      [
        wilson("Altered", summary.supported, summary.supported + summary.unsupported),
        wilson(
          "Wrong system",
          wrongSystem.supported,
          wrongSystem.supported + wrongSystem.unsupported,
        ),
        wilson(
          "False objection",
          trueControls.falseObjections,
          trueControls.falseObjections + trueControls.supported,
        ),
      ],
    ),
    chart(72, "Version comparison", "pair", "pass %", paired.basis, paired.points),
  ];
}
