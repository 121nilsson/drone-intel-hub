import { newestFirst, postTime, postedAt, readTime } from "@/entities/dispatch/post-time";
import type { RawDispatch } from "@/entities/dispatch/types";
import { consensus } from "@/entities/drone/consensus";
import { canonicalId } from "@/entities/drone/identity-group";
import { eventTime, independentOutlets } from "@/entities/drone/reported-events";
import type { Incident } from "@/entities/incident/types";
import type {
  Drone,
  ReportedEvent,
  ReportedEventSource,
  SpecAttribute,
  SpecClaim,
} from "@/entities/drone/types";
import { newClaimLines, readableFigure } from "@/features/briefing/new-claims";
import { isImported, isReferenceClaim } from "@/features/briefing/reference";
import { claimTimeIn, type Span } from "@/features/briefing/week-figures";
import { tallyWeek } from "@/features/briefing/week-tally";
import { placeWords } from "@/shared/ui/event-labels";

/**
 * What the 7-day briefing is built from: the week's REPORTING, not the week's catalog edits.
 *
 * The earlier briefing summarised catalog changes, so a Wikipedia reference import ("dozens of
 * newly imported systems") outweighed everything that was actually reported. Here reference data
 * is left out everywhere - imported entries, their history, and claims sourced to Wikipedia or
 * Wikidata - and the summary context is assembled from processed posts: which systems were
 * reported and by how many outlets, which systems appeared for the first time, which new spec
 * claims arrived and whether they are disputed, plus a few report excerpts so the summary can
 * speak about events and not just counts.
 *
 * Pure, so it is tested without a page and the context string is reproducible. The shared summary
 * is reused by age, not by context: a changed context alone never writes a new one.
 */

export const WEEK_MS = 7 * 86_400_000;

export interface ReportedSystem {
  drone: Drone;
  posts: number;
  outlets: string[];
}

export interface NewClaim {
  drone: Drone;
  spec: SpecAttribute;
  claim: SpecClaim;
  disputed: boolean;
}

export interface Headline {
  id: string;
  date: string;
  outlet: string;
  url: string;
  excerpt: string;
  systems: Drone[];
}

/** An event a post of the week reported, with the system it is about. */
export interface WeekEvent {
  drone: Drone;
  event: ReportedEvent;
  outlets: number;
}

export interface BriefingData {
  reports: number;
  outlets: number;
  reported: ReportedSystem[];
  newSystems: Drone[];
  newClaims: NewClaim[];
  events: WeekEvent[];
  /** The week's incidents not linked to a system; `events` holds the others. */
  unlinked: Incident[];
  headlines: Headline[];
  context: string;
}

/**
 * The entry an id stands for today: a post keeps the id it was filed under when that entry is
 * merged into another. `stored` holds the merged entries too, `shown` the ones the page names.
 */
export function entryResolver(
  shown: readonly Drone[],
  stored: readonly Drone[],
): (id: string) => string | undefined {
  const all = new Map(stored.map((d) => [d.id, d]));
  const ids = new Set(shown.map((d) => d.id));
  return (id) => {
    const today = canonicalId(id, all);
    return ids.has(today) ? today : undefined;
  };
}

const flat = (s: string, max: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/**
 * Where, for the summary's prompt. A launch site must not be told as the place that was hit, and a
 * place the register could not settle is the report's own wording, cut short.
 */
function whereUnlinked(i: Incident): string {
  const country = i.country ? ` (${i.country})` : "";
  if (i.unplaced === "launch_site") return `only the launch site is stated${country}`;
  if (i.place) return `${placeWords(i.place)}${country}`;
  return `${i.placeText ? flat(i.placeText, 80) : "place not stated"}${country}`;
}

/** The entries first added from reporting in a span; not those of the reference import. */
export const newSystemsIn = (drones: readonly Drone[], { from, to }: Span): Drone[] =>
  drones.filter((d) => {
    const at = Date.parse(d.createdAt);
    return at > from && at < to && !isImported(d);
  });

export function buildBriefing(
  drones: readonly Drone[],
  dispatches: readonly RawDispatch[],
  now = Date.now(),
  incidents: readonly Incident[] = [],
  resolve: (id: string) => string | undefined = entryResolver(drones, drones),
): BriefingData {
  const byId = new Map(drones.map((d) => [d.id, d]));

  const posts = newestFirst(
    dispatches.filter((d) => d.status === "processed" && now - postTime(d) < WEEK_MS),
  );
  const systemsOf = (post: RawDispatch) => [
    ...new Set((post.droneIds ?? []).flatMap((id) => resolve(id) ?? [])),
  ];
  const linked = posts.filter((d) => systemsOf(d).length > 0);

  const week = tallyWeek(posts, { from: -Infinity, to: Infinity }, resolve);
  const reported = [...week.systems]
    .map(([id, t]) => ({ drone: byId.get(id)!, posts: t.posts, outlets: t.outlets }))
    .sort((a, b) => b.outlets.length - a.outlets.length || b.posts - a.posts);

  const newSystems = newSystemsIn(drones, { from: now - WEEK_MS, to: Infinity });

  const postAt = new Map(dispatches.map((d) => [d.id, postTime(d)]));
  const inWeek = (c: SpecClaim) => now - (claimTimeIn(c, postAt) ?? 0) < WEEK_MS;
  const newClaims: NewClaim[] = [];
  for (const drone of drones) {
    for (const spec of drone.specs) {
      // Only figures: "Dimensions: smaller" or "Range: Long-range" is a model paraphrasing the
      // report, not a specification, and would crowd the real numbers out of the summary.
      const fresh = spec.claims.filter(
        (c) => inWeek(c) && !isReferenceClaim(c) && /\d/.test(String(c.value)),
      );
      if (!fresh.length) continue;
      const disputed = consensus(spec).disputed;
      for (const claim of fresh) newClaims.push({ drone, spec, claim, disputed });
    }
  }
  newClaims.sort((a, b) => b.claim.date.localeCompare(a.claim.date));

  // Events the week's reports state, wherever the event itself happened. A report is placed as its
  // post is above; the date stamped on the event stands in where the post is not at hand.
  const reportAt = (s: ReportedEventSource) =>
    postAt.get(s.sourceId ?? "") ?? readTime(s.publishedAt) ?? readTime(s.date) ?? 0;
  const events: WeekEvent[] = drones
    .flatMap((drone) =>
      (drone.reportedEvents ?? [])
        .filter((event) => event.sources.some((s) => now - reportAt(s) < WEEK_MS))
        .map((event) => ({ drone, event, outlets: independentOutlets(event) })),
    )
    .sort((a, b) => eventTime(b.event).localeCompare(eventTime(a.event)));

  const headlines: Headline[] = linked.slice(0, 12).map((post) => ({
    id: post.id,
    date: postedAt(post),
    outlet: post.sourceName,
    url: post.url,
    excerpt: flat(post.text, 220),
    systems: systemsOf(post).map((id) => byId.get(id)!),
  }));

  const { outlets } = week;
  const where = (w: WeekEvent) =>
    `${w.event.place ? `, ${w.event.place}` : ""}${w.event.country ? ` (${w.event.country})` : ""}`;
  const eventsLine = events.length
    ? `Events the week's reports state (kind, system, place, date as stated, outlets): ${events
        .slice(0, 25)
        .map(
          (w) =>
            `${w.event.kind} - ${w.drone.name}${where(w)}, ${w.event.date ?? "date not stated"}, ${w.outlets} ${w.outlets === 1 ? "outlet" : "outlets"}`,
        )
        .join("; ")}.`
    : "";
  // One of these can still name a system: the event reader does not link what it finds.
  const unlinked = incidents.filter((i) => !i.systems.length);
  // The server lists them in a fixed order, so the same week gives the same line.
  const unlinkedLine = unlinked.length
    ? `Further events the week's reports state, not linked to a catalogued system here (kind, weapon, place, date as stated, outlets): ${unlinked
        .slice(0, 25)
        .map(
          (i) =>
            `${i.kind} - ${i.weapons.map((w) => (w === "not_stated" ? "weapon not stated" : w)).join(" and ")}, ${whereUnlinked(i)}, ${i.date ?? "date not stated"}, ${i.outlets} ${i.outlets === 1 ? "outlet" : "outlets"}`,
        )
        .join("; ")}.`
    : "";
  const context = [
    `Window: last 7 days. ${posts.length} drone-related reports from ${outlets} outlets; ${linked.length} named a catalogued system.`,
    `Most reported systems: ${
      reported
        .slice(0, 12)
        .map((r) => `${r.drone.name} (${r.posts} reports, ${r.outlets.length} outlets)`)
        .join("; ") || "none"
    }.`,
    `Systems seen in reporting for the first time: ${
      newSystems.map((d) => `${d.name} (${d.domain}, ${d.origin})`).join("; ") || "none"
    }.`,
    // With their unit, and without what the checks rejected, so the summary cannot repeat a figure
    // the page itself leaves out.
    `New specification claims: ${
      newClaimLines(newClaims)
        .slice(0, 25)
        .map(
          (l) =>
            `${l.drone.name} ${l.spec.label}: ${readableFigure(l.figure, l.converted)} (${l.outlets.join(", ")})${l.unconfirmed ? " - unconfirmed" : ""}${l.disputed ? " - disputed" : ""}`,
        )
        .join("; ") || "none"
    }.`,
    `Report excerpts:\n${
      headlines
        .map(
          (h) =>
            `- ${h.date.slice(0, 10)} ${h.outlet} [${h.systems.map((s) => s.name).join(", ")}]: ${h.excerpt}`,
        )
        .join("\n") || "none"
    }`,
    ...(eventsLine ? [eventsLine] : []),
    ...(unlinkedLine ? [unlinkedLine] : []),
  ].join("\n");

  return {
    reports: posts.length,
    outlets,
    reported,
    newSystems,
    newClaims,
    events,
    unlinked,
    headlines,
    context,
  };
}
