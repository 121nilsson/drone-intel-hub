import {
  box,
  bucket,
  byDate,
  chart,
  day,
  groups,
  hist,
  point,
  ratio,
  safeLabel,
  sum,
  tally,
  timeline,
  type Query,
} from "@/entities/analytics/charts";
import type { RawDispatch } from "@/entities/dispatch/types";
import { independenceContext } from "@/entities/drone/independence-context";
import { detectLanguagePreD0 } from "@/entities/normalization/language-legacy";
import { echoNetworks, type EchoLink, type EchoPost } from "@/entities/source/echo-network";
import type { MonitoredSource } from "@/entities/source/types";
import type { Fetch } from "@/shared/contracts/analytics";
export const collected = (d: RawDispatch) => Date.parse(d.createdAt);
export function reporting(q: Query, posts: RawDispatch[]) {
  // A web page may state a day and no hour ("2026-11-03"): it has no place on a clock.
  const pub = posts.filter(
    (p) => p.publishedAt && p.publishedAt.length > 10 && Number.isFinite(Date.parse(p.publishedAt)),
  );
  const hour = (p: RawDispatch) => String(new Date(p.publishedAt!).getUTCHours()).padStart(2, "0");
  const kept = posts.filter((p) => p.text?.trim());
  const text =
    kept.length + " retained texts · " + (posts.length - kept.length) + " empty or expired";
  return [
    chart(
      1,
      "Collection calendar",
      "calendar",
      "posts",
      "Posts collected per UTC date",
      timeline(posts, { ...q, resolution: "day" }, collected),
      true,
    ),
    chart(
      2,
      "Reporting volume",
      "column",
      "posts",
      "Posts by collection time",
      timeline(posts, q, collected),
      true,
    ),
    chart(
      3,
      "Publishing clock",
      "clock",
      "posts",
      pub.length + " known publication timestamps in collection cohort · UTC",
      tally(pub, hour),
    ),
    chart(
      4,
      "Weekly rhythm",
      "matrix",
      "posts",
      "Weekday by publication hour · UTC",
      tally(
        pub,
        hour,
        (p) =>
          ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(p.publishedAt!).getUTCDay()]!,
      ),
    ),
    chart(
      5,
      "Language mix",
      "stack",
      "posts",
      text + " · detected from first 512 characters",
      tally(
        kept,
        (p) => bucket(collected(p), q.resolution),
        (p) => String(detectLanguagePreD0(p.text)),
      ).sort(byDate),
      true,
    ),
    chart(
      6,
      "Report length",
      "column",
      "posts",
      text + " · characters",
      hist(
        kept.map((p) => (p as RawDispatch & { chars?: number }).chars ?? p.text.length),
        [50, 100, 200, 500, 1000, 2000, 5000, 10000],
      ),
    ),
    chart(
      7,
      "Publication lag",
      "box",
      "hours",
      "Median, interquartile range and tails by source · nonnegative lag",
      groups(pub, (p) => p.sourceName).map(([k, g]) =>
        box(
          k,
          g.map((p) => (collected(p) - Date.parse(p.publishedAt!)) / 3600000).filter((v) => v >= 0),
        ),
      ),
    ),
    chart(
      8,
      "Duplicate share",
      "line",
      "%",
      "Currently marked duplicate / collected",
      timeline(posts, q, collected, (g) =>
        ratio(g.filter((p) => p.status === "duplicate").length, g.length),
      ),
      true,
    ),
  ];
}
export function yieldChart(posts: RawDispatch[]) {
  return chart(
    10,
    "Source yield",
    "stack",
    "posts",
    "Current status by collecting source",
    tally(
      posts,
      (p) => p.sourceName,
      (p) => p.status,
    ),
  );
}
export function sources(
  q: Query,
  posts: RawDispatch[],
  fetches: Fetch[],
  sources: MonitoredSource[],
  echo: EchoPost[],
  now: number,
) {
  const directory = new Map(sources.map((v) => [v.id, v]));
  const label = (v: Fetch) => directory.get(v.id)?.name ?? "Unlisted";
  const fs = fetches.filter((v) => !q.filter || safeLabel(label(v)) === q.filter);
  const period = (v: Fetch) => bucket(v.at, q.resolution);
  const success = (a: Fetch[]) => ratio(a.filter((f) => f.ok).length, a.length);
  const by = groups(fs, label);
  const pairs: EchoLink[] = [];
  const resolver = independenceContext(sources, undefined, now).resolver;
  const net = echoNetworks(echo, {
    at: new Date(now).toISOString(),
    ...(resolver ? { resolver } : {}),
    onPair: (l) => pairs.push(l),
  });
  const links = (a: EchoLink[]) =>
    a
      .map((l) =>
        point(net.names[l.echo] ?? l.echo, 100 * l.share, net.names[l.of] ?? l.of, {
          n: l.total,
          detail: l.shared + " shared",
        }),
      )
      .filter(
        (p) => !q.filter || safeLabel(p.label) === q.filter || safeLabel(p.series!) === q.filter,
      );
  const discovery = fs.filter((f) => f.at >= Date.parse(directory.get(f.id)?.discovered?.at ?? ""));
  const context = "Latest 90 days · " + echo.length + " posts · directed shared / outlet total";
  return [
    chart(
      9,
      "Source efficiency",
      "scatter",
      "%",
      "X fetched · Y relevant / fetched · size relevant · colour fetch success ≥ 95%",
      by.map(([k, g]) => {
        const x = sum(g.map((v) => v.fetched)),
          n = sum(g.map((v) => v.relevant));
        return point(k, ratio(n, x), success(g) >= 95 ? "Healthy" : "Degraded", { x, n });
      }),
    ),
    yieldChart(posts),
    chart(
      11,
      "Echo network",
      "graph",
      "%",
      context + " · at least 10 posts and 30%",
      links(net.links),
    ),
    chart(
      12,
      "Source overlap",
      "matrix",
      "%",
      context + " · observed nonzero pairs before thresholds",
      links(pairs).sort((a, b) => b.value - a.value),
    ),
    chart(
      13,
      "Fetch success",
      "line",
      "%",
      "Successful fetches / logged fetches",
      by.flatMap(([k, g]) => timeline(g, q, (f) => f.at, success, k)),
      true,
    ),
    chart(
      14,
      "Source silence",
      "matrix",
      "state",
      "−1 all failed · 0 quiet · 1 active · gaps unknown",
      by
        .flatMap(([k, g]) =>
          groups(g, period).map(([t, list]) =>
            point(t, list.every((l) => !l.ok) ? -1 : list.some((l) => l.fetched) ? 1 : 0, k, {
              n: list.length,
            }),
          ),
        )
        .sort(byDate),
      true,
    ),
    chart(
      15,
      "Source concentration",
      "pareto",
      "posts",
      "Share of collected reports by source",
      tally(posts, (p) => p.sourceName),
    ),
    chart(
      16,
      "Discovery cohorts",
      "matrix",
      "%",
      "Relevant / fetched by week since discovery · rows are discovery months",
      groups(discovery, (f) =>
        bucket(Date.parse(directory.get(f.id)!.discovered!.at), "month"),
      ).flatMap(([k, g]) =>
        groups(g, (f) =>
          String(
            1 + Math.floor((f.at - Date.parse(directory.get(f.id)!.discovered!.at)) / (7 * day)),
          ),
        ).map(([w, l]) =>
          point(w, ratio(sum(l.map((v) => v.relevant)), sum(l.map((v) => v.fetched))), k, {
            n: l.length,
          }),
        ),
      ),
    ),
  ];
}
