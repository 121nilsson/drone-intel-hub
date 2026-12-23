import {
  bounded,
  chart,
  day,
  empty,
  inRange,
  safeLabel,
  timeline,
  type Query,
  type Report,
} from "@/entities/analytics/charts";
import { rowLimit } from "@/shared/contracts/analytics";
import type { EvalReport } from "../evaluation/evaluation-types";
import { ECHO_POST_LIMIT } from "../identity/independence.server";
import { autonomySwitchEnabled } from "../autonomy/switches.server";
import { serverServices } from "../server-services.server";
import { verifierControlsStatus } from "../verification/controls.server";
import { evaluation, f1Chart } from "./evaluation";
import { autonomy, catalog, evidence, observed } from "./evidence";
import { infrastructure } from "./infrastructure";
import { dimensions, models } from "./models";
import { pipeline } from "./pipeline";
import { collected, reporting, sources } from "./reporting";
import { limits, mediaCharts } from "./resources.server";

export async function analyticsReport(q: Query): Promise<Report> {
  const { backend, analytics: repo, evaluation: evalRepo, echo } = serverServices();
  const r = empty(),
    s = q.section,
    now = Date.now();
  if (!repo) {
    r.notices.push("Analytics needs PostgreSQL. No server archive is configured.");
    return r;
  }
  const check = <T>(a: T[], source: string, limit = rowLimit) => {
    if (a.length >= limit)
      r.notices.push(
        source +
          " limited to latest " +
          limit.toLocaleString("en-US") +
          " rows. Totals may be partial.",
      );
    return a;
  };
  /** Stored evaluations in the window, oldest first. */
  const evaluations = async () => {
    const newest = await evalRepo.recentReports(100);
    // The limit cuts the window short only when the oldest row read still lies inside it.
    const cut = newest.length === 100 && inRange(newest.at(-1)!.generatedAt.getTime(), q);
    return check(newest, "Evaluations", cut ? 100 : Infinity)
      .filter((v) => inRange(v.generatedAt.getTime(), q))
      .reverse()
      .map((v) => v.report as unknown as EvalReport);
  };
  const samples = await repo.samples(q);
  const events = check(await repo.ledger(q), "Ledger");
  const overlay = new Set([
    "model_route_applied",
    "rule_auto_activated",
    "rule_quarantined",
    "ai_budget_corrected",
    "ai_budget_deferred",
    "ai_budget_resumed",
  ]);
  let version = "";
  for (const e of [...events].reverse()) {
    if (e.version && e.version !== version) {
      version = e.version;
      r.events.push({ at: e.at, label: version });
    } else if (overlay.has(e.action)) r.events.push({ at: e.at, label: e.action });
  }
  let pipelineKey = "";
  for (const sample of samples) {
    const k = Object.keys(sample.metrics).find((t) => t.startsWith("pipeline "));
    if (k && k !== pipelineKey) {
      pipelineKey = k;
      r.events.push({ at: sample.at, label: k });
    }
  }
  if (!samples.length && [0, 3, 4, 5, 7, 10].includes(s))
    r.notices.push(
      "No hourly observations in this window. History starts with the first successful ops:analytics run.",
    );
  if ([0, 1, 2, 7, 8, 10].includes(s)) {
    const all = check(await repo.posts(q), "Collected posts");
    if (s !== 10) r.choices = all.map((p) => p.sourceName);
    const posts = all.filter((p) => !q.filter || safeLabel(p.sourceName) === q.filter);
    if (!s) {
      const sends = check(await repo.sends(q), "AI attempts");
      const jobs = check(await repo.jobs(q), "Job runs").filter((j) => inRange(j.at, q));
      const series = [
        ...timeline(posts, q, collected, (g) => g.length, "Reports"),
        ...timeline(
          posts.filter((p) => p.status === "duplicate"),
          q,
          collected,
          (g) => g.length,
          "Duplicates",
        ),
        ...timeline(
          sends,
          q,
          (a) => a.at,
          (g) => g.length,
          "AI sends",
        ),
        ...timeline(
          sends.filter((a) => a.outcome === "success"),
          q,
          (a) => a.at,
          (g) => g.length,
          "AI successes",
        ),
        ...timeline(
          jobs,
          q,
          (a) => a.at,
          (g) => g.length,
          "Jobs",
        ),
        ...timeline(
          jobs.filter((j) => j.status === "failed"),
          q,
          (a) => a.at,
          (g) => g.length,
          "Failed jobs",
        ),
        ...timeline(
          jobs.filter((j) => j.status === "interrupted"),
          q,
          (a) => a.at,
          (g) => g.length,
          "Interrupted jobs",
        ),
        ...timeline(
          events,
          q,
          (a) => a.at,
          (g) => g.length,
          "Ledger entries",
        ),
        ...observed(samples, q, ["pending", "unread", "entries", "verified", "models", "sources"]),
      ];
      // Chart 0 carries the series the overview's figures and the correlation explorer read; the
      // other three are the overview's own, each also in its section, so a pinned one resolves.
      r.charts = [
        chart(
          0,
          "Activity explorer",
          "line",
          "count",
          "Counts per period and last sampled balances · archive coverage varies by series",
          series,
          true,
        ),
        ...reporting(q, posts).filter((c) => c.id === 2),
        ...evidence(q, [], events, samples, now).filter((c) => c.id === 25),
        f1Chart(await evaluations()),
      ];
      r.choices = [];
    }
    if (s === 1) r.charts = reporting(q, posts);
    if (s === 2) {
      const src = await (await backend.documents()).load("sources");
      const ech = check(
        await echo.echoPosts(new Date(now - 90 * day).toISOString(), ECHO_POST_LIMIT),
        "Echo posts",
        ECHO_POST_LIMIT,
      );
      r.charts = sources(
        q,
        posts,
        check(await repo.fetches(q), "Fetch log"),
        (src ?? []).map((d) => d.doc),
        ech,
        now,
      );
      r.notices.push(
        "Fetch history retains up to 90 days. Echo panels use the current 90-day window.",
      );
    }
    if (s === 7)
      r.charts = await mediaCharts(
        q,
        posts,
        samples,
        now,
        check(await repo.media(q), "Media"),
        (n) => r.notices.push(n),
      );
    if (s === 8) {
      const store = await backend.documents();
      const [c, d] = await Promise.all([store.load("candidates"), store.load("drones")]);
      const candidates = (c ?? []).map((r) => r.doc);
      // Standings read only the posts that candidates point at: look those up, not the archive.
      const ids = [...new Set(candidates.flatMap((x) => (x.dispatchId ? [x.dispatchId] : [])))];
      const archive = ids.length ? await store.loadByIds("dispatches", ids) : [];
      r.charts = pipeline(
        q,
        posts,
        candidates,
        (d ?? []).map((r) => r.doc),
        now,
        archive.map((r) => r.doc),
        autonomySwitchEnabled("queue_drain"),
      );
    }
    if (s === 10)
      r.charts = infrastructure(
        q,
        check(await repo.jobs(q), "Job runs"),
        check(await repo.backups(q), "Backups", 2000),
        samples,
        timeline(
          posts.filter(
            (p) => p.status === "processed" && inRange(Date.parse(p.processedAt ?? ""), q),
          ),
          q,
          (p) => Date.parse(p.processedAt!),
          (g) => g.length,
          "Processed",
        ),
      );
  }
  if (s === 3 || s === 4) {
    const ds = ((await (await backend.documents()).load("drones")) ?? []).map((d) => d.doc);
    r.charts = (s === 3 ? catalog : evidence)(q, ds, events, samples, now);
  }
  if (s === 5) r.charts = autonomy(q, events, samples);
  if (s === 6) {
    const sends = check(await repo.sends(q), "Attempts");
    r.choices = sends.flatMap(dimensions);
    r.notices.push(
      "Physical sends retained for 30 days. Limits and resets reflect current configuration.",
    );
    r.charts = models(
      q,
      sends,
      (await limits(now, [...new Set(sends.map((a) => a.provider))])).notes,
    );
  }
  if (s === 9) {
    r.charts = evaluation(
      await evaluations(),
      check(await repo.probes(q), "Checks"),
      await verifierControlsStatus(),
    );
    r.notices.push(
      "Known-answer history covers up to 90 days. Paired versions and calibration require newly stamped probes.",
    );
  }
  return bounded(r);
}
