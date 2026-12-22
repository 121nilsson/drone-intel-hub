import { completeness, fields, metadata } from "@/entities/analytics/catalog";
import {
  bucket,
  byDate,
  chart,
  day,
  groups,
  hist,
  inRange,
  point,
  ratio,
  sum,
  tally,
  timeline,
  type Query,
} from "@/entities/analytics/charts";
import { catalogueView } from "@/entities/drone/identity-group";
import type { Drone } from "@/entities/drone/types";
import { effectiveVerdict } from "@/entities/drone/verification-check";
import type { EventRow, Observation } from "@/shared/contracts/analytics";
import { HEARTBEAT_EVENT_KINDS, WITHDRAWAL_OF } from "@/shared/contracts/verification";

export function observed(
  samples: Observation[],
  q: Query,
  keys: string[],
  prefix = "",
  multiplier = 1,
) {
  const last = new Map<string, Observation>();
  for (const s of samples) last.set(bucket(s.at, q.resolution), s);
  return [...last].flatMap(([k, r]) =>
    keys.flatMap((key) =>
      r.metrics[key] === undefined
        ? []
        : [point(k, r.metrics[key]! * multiplier, key.slice(prefix.length))],
    ),
  );
}
export function named(samples: Observation[], prefix: string) {
  return [
    ...new Set(samples.flatMap((s) => Object.keys(s.metrics).filter((k) => k.startsWith(prefix)))),
  ];
}
export function catalog(
  q: Query,
  raw: Drone[],
  events: EventRow[],
  samples: Observation[],
  now: number,
) {
  const ds = catalogueView(raw),
    added = raw.filter((d) => inRange(Date.parse(d.createdAt), q));
  const kind = (d: Drone) =>
    d.reference || /^Imported from (Wikipedia|Wikidata)/.test(d.evolution[0]?.description ?? "")
      ? "Reference"
      : "Other";
  const age = (iso: string) => (now - Date.parse(iso)) / day;
  const counts = (name: string) => events.filter((e) => e.action === name).length;
  const growth = groups(
    added,
    q.metric === "Origin" ? (d) => (fields(d)[0] ? d.origin : "Unknown") : kind,
  ).flatMap(([s, list]) => {
    let n = 0;
    return timeline(
      list,
      q,
      (d) => Date.parse(d.createdAt),
      (g) => g.length,
      s,
    ).map((p) => ({ ...p, value: (n += p.value) }));
  });
  const matrix = metadata.flatMap((f, i) => {
    const n = ds.filter((d) => fields(d)[i]).length;
    return [
      point("Present", ratio(n, ds.length), f, { n }),
      point("Missing", ratio(ds.length - n, ds.length), f, { n: ds.length - n }),
    ];
  });
  return [
    chart(
      17,
      "Cumulative creations",
      "line",
      "records",
      (q.metric === "Origin" ? "Current country of origin" : "Reference vs other") +
        " · retained creations in window including redirects and retired entries",
      growth,
      true,
    ),
    chart(
      18,
      "Catalogue changes",
      "waterfall",
      "events",
      "Recorded changes only · excludes manual changes without a mapped action",
      [
        point("Created", added.length),
        point("Merged", -counts("merge_auto_applied")),
        point("Unmerged", counts("merge_auto_unapplied")),
        point("Retired", -counts("entry_auto_retired")),
        point("Restored", counts("entry_auto_restored")),
      ],
    ),
    chart(
      19,
      "Documentation completeness",
      "column",
      "entries",
      "Current visible catalogue · percent of six metadata fields present",
      hist(ds.map(completeness), [10, 20, 40, 60, 80, 100]),
    ),
    chart(
      20,
      "Catalogue age",
      "column",
      "entries",
      "Current visible entries · days since creation",
      hist(
        ds.map((d) => age(d.createdAt)),
        [1, 7, 30, 90, 180, 365, 730],
      ),
    ),
    chart(
      21,
      "Update recency",
      "column",
      "entries",
      "Current visible entries · days since last update",
      hist(
        ds.map((d) => age(d.updatedAt)),
        [1, 7, 30, 90, 180, 365],
      ),
    ),
    chart(
      22,
      "Reference mix",
      "donut",
      "records",
      "Reference marker or import history on retained creations in window",
      tally(added, kind),
    ),
    chart(
      23,
      "Field coverage",
      "matrix",
      "%",
      "Current presence across visible entries · presence does not establish verification",
      matrix,
    ),
    chart(
      24,
      "Completeness trend",
      "line",
      "%",
      "Last hourly observation per period · mean field coverage",
      observed(samples, q, ["coverage"]),
      true,
    ),
  ];
}
export function evidence(
  q: Query,
  raw: Drone[],
  events: EventRow[],
  samples: Observation[],
  now: number,
) {
  const claims = catalogueView(raw).flatMap((d) => d.specs.flatMap((s) => s.claims));
  const uncertain = claims.filter((c) => c.verification?.state === "uncertain");
  const runs = events.filter((e) => e.counts).sort((a, b) => a.at - b.at);
  const transitions = named(samples, "transition ").map((k) => {
    const [a, b] = k.slice(11).split(" → ");
    return point(a!, sum(samples.map((s) => s.metrics[k] ?? 0)), b!);
  });
  return [
    chart(
      25,
      "Verification evolution",
      "area",
      "claims",
      "After each retained verification run · catalogue-wide",
      runs.flatMap((e) =>
        ["verified", "uncertain", "rejected", "unverified"].map((k) =>
          point(new Date(e.at).toISOString(), e.counts![k]!, k),
        ),
      ),
      true,
    ),
    chart(
      26,
      "Evidence composition",
      "donut",
      "claims",
      "Current claims by extraction engine",
      tally(claims, (c) => c.extractionEngine ?? "Unknown"),
    ),
    chart(
      27,
      "Independent witnesses",
      "column",
      "verified claims",
      "Stored independent source count at verification",
      tally(
        claims.filter((c) => c.verification?.state === "verified"),
        (c) => String(c.verification!.independentSources),
      ).sort((a, b) => Number(a.label) - Number(b.label)),
    ),
    chart(
      28,
      "Uncertainty reasons",
      "pareto",
      "checks",
      "Applicable uncertain checks on currently uncertain claims · reasons can overlap",
      tally(
        uncertain.flatMap((c) =>
          c.verification!.checks.filter((t) => t.applicable && effectiveVerdict(t) === "uncertain"),
        ),
        (c) => c.kind,
      ),
    ),
    chart(
      29,
      "Age of uncertainty",
      "column",
      "claims",
      "Days since claim date for currently uncertain claims",
      hist(
        uncertain.map((c) => (now - Date.parse(c.date)) / day),
        [1, 7, 14, 30, 90, 180, 365],
      ),
    ),
    chart(
      30,
      "Dispute trend",
      "line",
      "%",
      "Disputed attributes / visible attributes at sample time",
      observed(samples, q, ["disputed"]),
      true,
    ),
    chart(
      31,
      "Reader agreement",
      "matrix",
      "claims",
      "Deterministic state × current second reading · only claims carrying both",
      tally(
        claims.filter((c) => c.verification && c.entailment),
        (c) => c.verification!.state,
        (c) => c.entailment!.verdict,
      ),
    ),
    chart(
      32,
      "Claim lifecycle",
      "flow",
      "changes",
      "Differences between hourly observations of unchanged claim identities · missing or ambiguous IDs excluded (" +
        (samples.at(-1)?.metrics["skipped"] ?? "unknown") +
        " at last sample)",
      transitions,
    ),
  ];
}
export function survival(rows: EventRow[], end: number) {
  const applied = new Set(Object.values(WITHDRAWAL_OF));
  return groups(
    rows.filter(
      (e) =>
        applied.has(e.action) &&
        e.at < end &&
        (e.undo === null ? e.reversible !== false : e.undo >= e.at),
    ),
    (e) => e.action,
  ).flatMap(([s, g]) => {
    const cases = g
      .map((e) => ({
        days: (Math.min(end, e.undo ?? end) - e.at) / day,
        event: e.undo !== null && e.undo < end,
      }))
      .sort((a, b) => a.days - b.days);
    let risk = cases.length,
      prob = 1;
    const result = [point("0", 100, s, { x: 0, n: risk })];
    for (const [k, list] of groups(cases, (c) => String(c.days))) {
      const failed = list.filter((c) => c.event).length;
      prob *= 1 - failed / risk;
      if (failed || list.length === risk)
        result.push(
          point(Number(k).toFixed(2), 100 * prob, s, {
            x: Number(k),
            n: risk,
            detail: failed + " withdrawn",
          }),
        );
      risk -= list.length;
    }
    return result;
  });
}
export function autonomy(q: Query, events: EventRow[], samples: Observation[]) {
  const decisions = events.filter((e) => !HEARTBEAT_EVENT_KINDS.includes(e.action));
  const date = (e: EventRow) => e.at;
  const action = (e: EventRow) => e.action;
  const repairs = decisions.filter(
    (e) => WITHDRAWAL_OF[e.action] || /repair|correction|restored/.test(e.action),
  );
  return [
    chart(
      33,
      "Automation calendar",
      "calendar",
      "events",
      "Non-analyst ledger entries excluding run heartbeats",
      timeline(
        decisions.filter((e) => e.actor !== "analyst"),
        { ...q, resolution: "day" },
        date,
      ),
      true,
    ),
    chart(
      34,
      "Decisions by action",
      "bar",
      "events",
      "Ledger actions excluding run heartbeats",
      tally(decisions, action),
    ),
    chart(
      35,
      "Decision survival",
      "survival",
      "%",
      "Kaplan–Meier · days since mapped application · n at risk · censored at window end · persistence does not prove correctness",
      survival(decisions, q.end),
    ),
    chart(
      36,
      "Reversal reasons",
      "pareto",
      "withdrawals",
      "Mapped withdrawals · grouped by actor and reason keywords",
      tally(
        decisions.filter((e) => WITHDRAWAL_OF[e.action]),
        (e) => e.reason,
      ),
    ),
    chart(
      37,
      "Human and machine",
      "stack",
      "events",
      "Ledger excluding run heartbeats",
      tally(
        decisions,
        (e) => bucket(e.at, q.resolution),
        (e) => (e.actor === "analyst" ? "Analyst" : "Automation"),
      ).sort(byDate),
      true,
    ),
    chart(
      38,
      "Loop activity",
      "matrix",
      "events",
      "Ledger actions by period",
      tally(decisions, (e) => bucket(e.at, q.resolution), action).sort(byDate),
      true,
    ),
    chart(
      39,
      "Trust and capacity",
      "line",
      q.metric === "Reversals" ? "%" : "actions",
      "Last observed loop cap or reversal rate · gaps when too few decisions",
      observed(
        samples,
        q,
        named(samples, q.metric === "Reversals" ? "reversals " : "cap "),
        q.metric === "Reversals" ? "reversals " : "cap ",
      ),
      true,
    ),
    chart(
      40,
      "Self-healing timeline",
      "matrix",
      "events",
      "Repairs, corrections and withdrawals",
      tally(repairs, (e) => bucket(e.at, q.resolution), action).sort(byDate),
      true,
    ),
  ];
}
