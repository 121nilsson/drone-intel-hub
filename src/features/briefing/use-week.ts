import { useMemo } from "react";
import { postTime, readTime } from "@/entities/dispatch/post-time";
import type { Drone } from "@/entities/drone/types";
import type { Incident } from "@/entities/incident/types";
import { WEEK_MS, newSystemsIn, type WeekEvent } from "@/entities/briefing/briefing-data";
import type { KpiCounts } from "@/features/briefing/kpis";
import { usePastPosts } from "@/features/briefing/use-past-posts";
import { eventRows } from "@/features/briefing/week-events";
import {
  figureCounts,
  weekFigures,
  type Span,
  type WeekFigures,
} from "@/entities/briefing/week-figures";
import { weekReports } from "@/features/briefing/week-reports";
import { tallyWeek, type TalliedPost, type WeekTally } from "@/entities/briefing/week-tally";
import { whyReported } from "@/features/briefing/why-reported";
import { useDispatches, useProcurementList, useSystemNames } from "@/shared/infra/use-services";

/** The numbers of the tiles for one week, the same way for both weeks. */
const kpiCounts = (tally: WeekTally, figures: WeekFigures): KpiCounts => ({
  figures: figureCounts(figures.rows),
  systems: tally.systems.size,
  posts: tally.posts,
  outlets: tally.outlets,
});

/**
 * What the panels show of the week, and the same counts for the week before. That one is older
 * than the posts at hand, so its posts come from the server; without them there is no comparison.
 */
export function useWeek({
  drones,
  now,
  filed,
  incidents,
  resolve,
}: {
  drones: readonly Drone[];
  now: number;
  filed: readonly WeekEvent[];
  /** Undefined while they are read, and when they cannot be. */
  incidents: readonly Incident[] | undefined;
  resolve: (id: string) => string | undefined;
}) {
  const dispatches = useDispatches();
  const names = useSystemNames();
  const procurements = useProcurementList();
  const span: Span = useMemo(() => ({ from: now - WEEK_MS, to: Infinity }), [now]);
  const spanBefore: Span = useMemo(() => ({ from: now - 2 * WEEK_MS, to: now - WEEK_MS }), [now]);
  const past = usePastPosts(spanBefore.from);
  // Both weeks are counted over the same posts: the server's, with the newer copy at hand on top.
  const posts = useMemo(() => {
    const all = new Map<string, TalliedPost>(
      past.status === "ok" ? past.posts.map((p) => [p.id, p]) : [],
    );
    for (const d of dispatches)
      if (d.status === "processed") all.set(d.id, d);
      else all.delete(d.id);
    return [...all.values()];
  }, [dispatches, past]);
  const postAt = useMemo(
    () =>
      new Map(
        [...(past.status === "ok" ? past.posts : []), ...dispatches].map((p) => [
          p.id,
          postTime(p),
        ]),
      ),
    [past, dispatches],
  );

  const events = useMemo(() => eventRows(filed, incidents, now), [filed, incidents, now]);
  const figures = useMemo(() => weekFigures(drones, postAt, span), [drones, postAt, span]);
  const thisWeek = useMemo(
    () => ({ counts: kpiCounts(tallyWeek(posts, span, resolve), figures) }),
    [posts, span, resolve, figures],
  );
  const lastWeek = useMemo(() => {
    if (past.status !== "ok") return past.status === "loading" ? undefined : null;
    const tally = tallyWeek(posts, spanBefore, resolve);
    return { tally, counts: kpiCounts(tally, weekFigures(drones, postAt, spanBefore)) };
  }, [past.status, posts, spanBefore, resolve, drones, postAt]);
  const reports = useMemo(
    () =>
      weekReports({
        posts: dispatches,
        from: span.from,
        resolve,
        drones,
        figures: figures.rows,
        events: events.rows,
        nameOf: names.of,
      }),
    [dispatches, span, resolve, drones, figures, events, names],
  );
  const why = useMemo(() => {
    const bought = new Set(
      procurements
        .filter((p) => (postAt.get(p.sourceId ?? "") ?? readTime(p.announcedAt) ?? 0) >= span.from)
        .flatMap((p) => (p.systemIds ?? []).flatMap((id) => resolve(id) ?? [])),
    );
    return (id: string) => whyReported(id, { events: events.rows, figures: figures.rows, bought });
  }, [procurements, postAt, span, resolve, events, figures]);
  const newBefore = useMemo(() => newSystemsIn(drones, spanBefore).length, [drones, spanBefore]);
  return { events, figures, thisWeek, lastWeek, reports, why, newBefore };
}
