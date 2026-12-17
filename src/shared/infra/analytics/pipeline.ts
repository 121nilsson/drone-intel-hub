import {
  bucket,
  chart,
  hist,
  inRange,
  tally,
  timeline,
  type Query,
} from "@/entities/analytics/charts";
import type { RawDispatch } from "@/entities/dispatch/types";
import { resolvesAt } from "@/entities/drone/queue-resolutions";
import { evidencePhotos } from "@/entities/media/types";
import { queueStandings } from "@/entities/drone/queue-standing";
import type { Candidate, Drone } from "@/entities/drone/types";
import { collected } from "./reporting";
export function pipeline(
  q: Query,
  p: RawDispatch[],
  candidates: Candidate[],
  drones: Drone[],
  now: number,
  archive: RawDispatch[] = [],
  drain = true,
) {
  const posts = new Map(archive.map((v) => [v.id, v]));
  const queue = [
    ...queueStandings({
      candidates,
      drones,
      now,
      drain,
      posts: (id) => {
        const x = posts.get(id);
        if (!x) return undefined;
        return {
          hasText: x.status === "processed" && !!x.text.trim(),
          handedBack: !!x.unreviewedHandBackAt,
          queued: x.status === "pending" || x.reanalyze === true,
          photos: evidencePhotos(x.media),
          publishedAt: x.publishedAt,
        };
      },
    }).values(),
  ];
  const processed = p.filter((v) => v.processedAt && v.status === "processed");
  const done = (v: RawDispatch) => Date.parse(v.processedAt!);
  const base = "Collection cohort · current or last retained state";
  const flow = tally(
    p,
    (v) => "Collected",
    (v) => v.status,
  );
  flow.push(
    ...tally(
      p.filter((v) => v.status === "processed"),
      (v) => "processed",
      (v) => v.outcome ?? "Other",
    ),
  );
  return [
    chart(57, "Processing flow", "flow", "posts", base, flow),
    chart(
      58,
      "Waiting for processing",
      "column",
      "posts",
      base + " · hours pending now",
      hist(
        p.filter((v) => v.status === "pending").map((v) => (now - collected(v)) / 3600000),
        [1, 6, 12, 24, 48, 72, 168, 720],
      ),
    ),
    chart(
      59,
      "Candidate standings",
      "bar",
      "candidates",
      "Current queue · drain " + (drain ? "on" : "off"),
      tally(
        queue,
        (s) => s.label,
        (s) => s.standing,
      ),
    ),
    chart(
      60,
      "Resolution forecast",
      "bar",
      "candidates",
      "Current queue · earliest planned action, estimates can change",
      tally(queue, (s) => {
        const r = resolvesAt(s, now);
        return r.kind === "date"
          ? bucket(r.due, "day")
          : r.kind === "sync"
            ? "Next sync"
            : "No fixed date";
      }),
    ),
    chart(
      61,
      "Throughput",
      "line",
      "posts",
      base + " · last processing in range",
      [
        ...timeline(p, q, collected, (g) => g.length, "In"),
        ...timeline(
          processed.filter((v) => inRange(done(v), q)),
          q,
          done,
          (g) => g.length,
          "Processed",
        ),
      ],
      true,
    ),
    chart(
      62,
      "Processing latency",
      "column",
      "posts",
      base + " · minutes from collection",
      hist(
        processed.map((v) => (done(v) - collected(v)) / 60000),
        [1, 5, 15, 30, 60, 180, 360, 1440],
      ),
    ),
    chart(
      63,
      "Analysis attempts",
      "column",
      "posts",
      base + " · recorded attempt count",
      tally(p, (v) => String(v.attempts ?? "Unknown")),
    ),
    chart(
      64,
      "Pipeline coverage",
      "bar",
      "posts",
      base + " · most recent version",
      tally(p, (v) => v.pipelineVersion ?? "Unstamped"),
    ),
  ];
}
