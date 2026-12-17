import {
  box,
  byDate,
  chart,
  groups,
  ordered,
  point,
  quantile,
  ratio,
  safeLabel,
  sum,
  tally,
  timeline,
  type Query,
} from "@/entities/analytics/charts";
import type { Send } from "@/shared/contracts/analytics";
export const model = (a: Send) => a.provider + " / " + a.model;
export const dimensions = (a: Send) => [
  model(a),
  "Provider · " + a.provider,
  "Task · " + a.purpose,
  "Size · " + a.band,
];
const metered = (a: Send) => a.input !== null && a.output !== null;
const success = (g: Send[]) => g.filter((a) => a.outcome === "success").length;
function performanceScore(g: Send[], metric: string) {
  const v = ordered(g.map((a) => a.duration));
  const known = g.filter(metered);
  switch (metric) {
    case "P50":
      return quantile(v, 0.5);
    case "P95":
      return quantile(v, 0.95);
    case "Timeouts":
      return ratio(g.filter((a) => a.outcome === "timeout").length, g.length);
    case "Tokens":
      return sum(known.map((a) => a.input! + a.output!)) / success(known);
    case "Weighted":
      return sum(known.map((a) => a.weighted!)) / success(known);
    default:
      return ratio(success(g), g.length);
  }
}
export function traces(sends: Send[]) {
  const links: { a: string; b: string }[] = [];
  for (const [, g] of groups(
    sends.filter((a) => a.key !== null && a.ordinal !== null),
    (a) => a.key!,
  )) {
    g.sort((a, b) => a.ordinal! - b.ordinal!);
    let prev = "Request",
      order = 0;
    for (const a of g) {
      const next = String(a.ordinal! + 1) + " " + a.kind + " · " + a.provider;
      links.push({ a: a.ordinal === order ? prev : "Missing send", b: next });
      prev = next;
      order = a.ordinal! + 1;
    }
    links.push({ a: prev, b: "Last seen · " + g.at(-1)!.outcome });
  }
  return tally(
    links,
    (l) => l.a,
    (l) => l.b,
  );
}
export function models(q: Query, sends: Send[], reset: string) {
  const scoped = sends.filter((a) => !q.filter || dimensions(a).map(safeLabel).includes(q.filter));
  const rows = scoped.filter((a) => a.outcome !== "pending");
  const ms = groups(rows, model);
  const hourly = (a: Send) => String(new Date(a.at).getUTCHours()).padStart(2, "0");
  const rank = q.metric || "Success";
  const race = ms.flatMap(([k, g]) =>
    timeline(
      g,
      q,
      (a) => a.at,
      (list) => performanceScore(list, rank),
      k,
    ),
  );
  const all = rows.filter(metered);
  return [
    chart(
      41,
      "Latency distribution",
      "box",
      "ms",
      "Median and quartiles · P95 and P99 in detail · finished sends",
      ms.map(([k, g]) =>
        box(
          k,
          g.map((a) => a.duration),
        ),
      ),
    ),
    chart(
      42,
      "Latency by hour",
      "matrix",
      "ms",
      "UTC hour × model · " + (rank === "P95" ? "P95" : "median"),
      ms.flatMap(([k, g]) =>
        groups(g, hourly).map(([h, l]) =>
          point(h, performanceScore(l, rank === "P95" ? rank : "P50"), k, { n: l.length }),
        ),
      ),
    ),
    chart(
      43,
      "Token efficiency",
      "line",
      "successes / M",
      "Successful metered sends per million raw tokens · " +
        (rows.length - all.length) +
        " incomplete excluded",
      ms.flatMap(([k, g]) =>
        timeline(
          g.filter(metered),
          q,
          (a) => a.at,
          (list) => (1e6 * success(list)) / sum(list.map((a) => a.input! + a.output!)),
          k,
        ),
      ),
      true,
    ),
    chart(
      44,
      "Retries and fallbacks",
      "flow",
      "requests",
      "Observed send paths in filter · " +
        scoped.filter((a) => !a.key).length +
        " legacy unlinked · last outcome may be partial",
      traces(scoped),
    ),
    chart(
      45,
      "Input vs output",
      "scatter",
      "output tokens",
      "X input tokens · one dot per metered send",
      all.map((a) => point(new Date(a.at).toISOString(), a.output!, model(a), { x: a.input! })),
    ),
    chart(
      46,
      "Model failures",
      "stack",
      "sends",
      "Completed unsuccessful sends",
      tally(
        rows.filter((a) => a.outcome !== "success"),
        model,
        (a) => a.outcome,
      ),
    ),
    chart(
      47,
      "Performance race",
      "race",
      rank.startsWith("P")
        ? "ms"
        : rank === "Weighted" || rank === "Tokens"
          ? "tokens / success"
          : "%",
      rank + " per period · token ratios use metered sends · compare like tasks and sizes",
      race.sort(byDate),
      true,
    ),
    chart(
      48,
      "Hourly quota burn",
      "line",
      "weighted tokens",
      "Metered, server funded · resets and projections at current pace. " + reset,
      groups(
        all.filter((a) => !a.funded),
        model,
      ).flatMap(([k, g]) =>
        timeline(
          g,
          { ...q, resolution: "hour" },
          (a) => a.at,
          (l) => sum(l.map((a) => a.weighted!)),
          k,
        ),
      ),
      true,
    ),
  ];
}
