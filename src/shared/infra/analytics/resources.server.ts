import {
  bucket,
  chart,
  groups,
  hist,
  inRange,
  point,
  ratio,
  sum,
  tally,
  timeline,
  type Point,
  type Query,
} from "@/entities/analytics/charts";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { AnalyticsRepo, Observation } from "@/shared/contracts/analytics";
import { budgetPolicy } from "../ai-budget.server";
import { getEnabledProviders } from "../ai-providers";
import { imageTokenBudget, OUTPUT_RESERVE } from "../media/image-reading.server";
import { mediaStatus } from "../media/media-status.server";
import { serverServices } from "../server-services.server";
import { observed } from "./evidence";
export function quotaPace(
  state: { nextDay: string; nextWeek: string },
  now: number,
  cap: number,
  left: number,
  weekly: boolean,
) {
  const h = (Date.parse(state.nextDay) - now) / 3600000,
    elapsed = 24 - h;
  const estimate = elapsed > 0 && cap > left ? (left * elapsed) / (cap - left) : Infinity;
  const detail =
    left.toFixed(0) +
    " left · resets " +
    (weekly ? state.nextWeek : state.nextDay).slice(0, 16) +
    " UTC" +
    (left === 0
      ? weekly
        ? " · weekly quota exhausted"
        : " · daily limit reached"
      : estimate < h
        ? " · empty in " + estimate.toFixed(1) + "h"
        : " · within pace");
  return detail;
}
export async function limits(now: number, providers?: string[]) {
  const preview = serverServices().aiUsage.budget?.preview;
  const points: Point[] = [],
    notes: string[] = [];
  for (const p of getEnabledProviders()) {
    if (providers && !providers.includes(p.name)) continue;
    try {
      const policy = budgetPolicy(p.name);
      if (!policy) {
        notes.push(p.name + " uncapped in app");
        continue;
      }
      if (!preview) throw Error();
      const state = await preview(policy);
      for (const dir of ["input", "output"] as const) {
        const { rawRemaining, daily } = state.limits[dir];
        const raw = policy.daily[dir];
        const make = (cap: number, left: number, unit: string, weekly = false) => {
          const detail = quotaPace(state, now, cap, left, weekly);
          points.push(
            point(p.name + " " + dir + " " + unit, cap ? ratio(cap - left, cap) : 100, "", {
              detail,
            }),
          );
          notes.push(p.name + " " + dir + " " + unit + " " + detail);
        };
        if (raw !== null && rawRemaining !== null) make(raw, rawRemaining, "raw");
        if (daily) make(daily.allowance, daily.remaining, "weighted", daily.weeklyRemaining === 0);
      }
      if (state.estimated || state.incomplete) notes.push(p.name + " includes estimated usage");
    } catch {
      notes.push(p.name + " budget read failed");
    }
  }
  return { points, notes: notes.join(" · ") };
}
export async function imageLimits(now: number) {
  const [status, budget] = await Promise.all([mediaStatus(), imageTokenBudget()]);
  if (!status.stats || !status.budgets) throw Error("Media totals unavailable");
  const { storedTotal, maxBytes, storedToday, dailyBytes } = status.budgets;
  const providers = await limits(
    now,
    status.reading.readers.map((r) => r.provider),
  );
  const used = budget.used,
    cap = budget.ceiling;
  const left = Math.max(0, Math.floor((cap.output - used.output) / OUTPUT_RESERVE));
  const bars = [
    point("Shared input", ratio(used.input, cap.input), "", {
      detail: used.input + " / " + cap.input,
    }),
    point("Shared output", ratio(used.output, cap.output), "", {
      detail: used.output + " / " + cap.output,
    }),
    point("Storage today", ratio(storedToday, dailyBytes)),
    point("Total storage", ratio(storedTotal, maxBytes)),
    ...providers.points,
  ].sort((a, b) => b.value - a.value);
  return {
    status,
    chart: chart(
      51,
      "Image budgets",
      "bullet",
      "%",
      "Highest utilization first · shared output allows at most " +
        left +
        " more reservations of " +
        OUTPUT_RESERVE +
        " before UTC midnight · other limits apply. " +
        providers.notes,
      bars,
    ),
  };
}
export async function mediaCharts(
  q: Query,
  p: RawDispatch[],
  samples: Observation[],
  now: number,
  rows: Awaited<ReturnType<AnalyticsRepo["media"]>>,
  notice: (text: string) => void = () => {},
) {
  // The archive rows still chart when the image store's totals cannot be read.
  const totals = await imageLimits(now).catch(() => null);
  if (!totals)
    notice(
      "Image storage totals could not be read. Reading progress, budgets and storage outlook are left out.",
    );
  const saved = rows.filter((m) => inRange(m.at, q)),
    reads = rows.filter((m) => m.read !== null && inRange(m.read, q));
  const files = timeline(
    saved,
    q,
    (m) => m.at,
    (g) => g.length,
    "Stored",
  );
  const attachments = p.flatMap((d) => d.media ?? []);
  const history = observed(samples, q, ["media"], "", 1 / 1048576);
  const outlook = (status: NonNullable<typeof totals>["status"]) => {
    const { storedTotal, maxBytes } = status.budgets!;
    const days = groups(
      status.stats!.byDay.filter((v) => v.day !== bucket(now, "day")),
      (r) => r.day,
    );
    const rate = sum(days.flatMap(([, v]) => v.map((r) => r.bytes))) / 13;
    const remaining = Math.max(0, maxBytes - storedTotal);
    const forecast =
      rate > 0
        ? "About " + Math.ceil(remaining / rate) + " days to limit at recent gross pace"
        : "Waiting for stored bytes";
    return [
      chart(50, "Reading progress", "donut", "images", "Current retained assets", [
        point("Read", status.stats!.read),
        point("Unread", status.stats!.unread),
      ]),
      totals!.chart,
      chart(
        52,
        "Storage outlook",
        "line",
        "MiB",
        forecast + " · assumes no removals and 13 full UTC days of retained arrivals",
        history,
        true,
      ),
    ];
  };
  return [
    chart(
      49,
      "Image growth",
      "column",
      q.metric === "MiB" ? "MiB" : "images",
      "Retained images by storage date",
      q.metric === "MiB"
        ? timeline(
            saved,
            q,
            (m) => m.at,
            (g) => sum(g.map((v) => v.bytes)) / 1048576,
          )
        : files,
      true,
    ),
    ...(totals ? outlook(totals.status) : []),
    chart(
      53,
      "Image fetch issues",
      "pareto",
      "attachments",
      "Unstored references still attached to cohort",
      tally(
        attachments.filter((a) => !a.asset),
        (a) => a.error ?? "Pending",
      ),
    ),
    chart(
      54,
      "Image sizes",
      "column",
      "images",
      "Retained arrivals in KiB",
      hist(
        saved.map((m) => m.bytes / 1024),
        [32, 64, 128, 256, 512, 1024, 2048, 4096],
      ),
    ),
    chart(
      55,
      "Image reuse",
      "column",
      "assets",
      "Number of distinct posts per stored asset",
      tally(
        groups(
          p.flatMap((d) => [...new Set((d.media ?? []).map((m) => m.asset).filter(Boolean))]),
          (k) => k!,
        ),
        ([, g]) => String(g.length),
      ),
    ),
    chart(
      56,
      "Image backlog",
      "line",
      "images",
      "Retained arrivals, recorded reads and sampled queue",
      [
        ...files,
        ...timeline(
          reads,
          q,
          (m) => m.read!,
          (g) => g.length,
          "Read",
        ),
        ...observed(samples, q, ["unread"]),
      ],
      true,
    ),
  ];
}
