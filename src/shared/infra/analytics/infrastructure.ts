import {
  box,
  bucket,
  byDate,
  chart,
  groups,
  inRange,
  point,
  ratio,
  tally,
  type Point,
  type Query,
} from "@/entities/analytics/charts";
import type { Job, Observation } from "@/shared/contracts/analytics";
import { named, observed } from "./evidence";
export function concurrency(jobs: Job[], q: Query) {
  const delta = new Map<number, number>();
  for (const j of jobs) {
    if (j.duration === null || j.status === "interrupted") continue;
    const a = Math.max(q.start, j.at),
      b = Math.min(q.end, j.at + j.duration);
    if (a >= b) continue;
    delta.set(a, (delta.get(a) ?? 0) + 1);
    delta.set(b, (delta.get(b) ?? 0) - 1);
  }
  let count = 0;
  return [...delta]
    .sort(([a], [b]) => a - b)
    .map(([t, d]) => point(new Date(t).toISOString(), (count += d)));
}
export function infrastructure(
  q: Query,
  jobs: Job[],
  backups: { at: number; status: string; bytes: number | null }[],
  s: Observation[],
  throughput: Point[],
) {
  const known = jobs.filter((j) => j.duration !== null && j.status !== "interrupted");
  const last = s.at(-1)?.metrics;
  const dump = backups.find(
    (b) => (b.status === "ok" || b.status === "unverified") && b.bytes !== null,
  )?.bytes;
  const key = q.metric === "Memory" ? "rss" : q.metric === "I/O" ? "io" : "cpu";
  const runtime = observed(s, q, [key], "", key === "rss" ? 1 / 1048576 : 1);
  const signal = (p: Point[]) => {
    const max = Math.max(0, ...p.map((v) => v.value));
    return p.map((v) => ({
      ...v,
      detail: v.value.toFixed(2) + " " + v.series,
      value: max ? ratio(v.value, max) : 0,
    }));
  };
  return [
    chart(
      73,
      "Job execution",
      "gantt",
      "seconds",
      "Completed spans intersecting range · " +
        (jobs.length - known.length) +
        " unknown durations omitted",
      known.map((j) =>
        point(j.task, j.duration! / 1000, j.status, {
          x: j.at,
          detail: j.trigger + " · " + new Date(j.at).toISOString(),
        }),
      ),
    ),
    chart(
      74,
      "Job duration",
      "box",
      "seconds",
      "Completed job durations · median and quartiles",
      groups(known, (j) => j.task).map(([k, g]) =>
        box(
          k,
          g.map((j) => j.duration! / 1000),
        ),
      ),
    ),
    chart(
      75,
      "Job health",
      "matrix",
      "runs",
      "Starts by period · most severe status in each cell",
      groups(
        jobs.filter((j) => inRange(j.at, q)),
        (j) => j.task,
      )
        .flatMap(([k, g]) =>
          groups(g, (j) => bucket(j.at, q.resolution)).map(([t, l]) =>
            point(t, l.length, k, {
              detail:
                ["failed", "interrupted", "alert", "running", "ok", "skipped"].find((z) =>
                  l.some((v) => v.status === z),
                ) ?? "Other",
            }),
          ),
        )
        .sort(byDate),
      true,
    ),
    chart(
      76,
      "Concurrent jobs",
      "line",
      "jobs",
      "Completed spans only · unknown end times excluded",
      concurrency(known, q),
      true,
    ),
    chart(
      77,
      "Database growth",
      "line",
      "MiB",
      "Database and six largest user tables per observation",
      observed(s, q, ["bytes", ...named(s, "table ")], "", 1 / 1048576),
      true,
    ),
    chart(
      78,
      "Backup health",
      "matrix",
      "runs",
      "OK includes scratch restore · unverified means dump only",
      tally(
        backups,
        (r) => bucket(r.at, "day"),
        (r) => r.status,
      ).sort(byDate),
      true,
    ),
    chart(
      79,
      "Storage composition",
      "tree",
      "MiB",
      "Last sampled DB and media plus latest recorded dump in window · excludes unmeasured disk",
      [
        ...(last
          ? [point("Database", last["bytes"]! / 1048576), point("Images", last["media"]! / 1048576)]
          : []),
        ...(dump != null ? [point("Latest dump", dump / 1048576)] : []),
      ],
    ),
    chart(
      80,
      "Runtime and throughput",
      "line",
      "% of peak",
      "Process CPU % of one core or file I/O ops/s since start, or RSS MiB · processed cohort count · raw values in detail",
      [...signal(runtime), ...signal(throughput)],
      true,
    ),
  ];
}
