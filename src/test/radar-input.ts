import { SEED_DRONES } from "@/entities/drone/seed";
import type { Drone, ReportedEvent, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import type { RadarMention, RadarPost } from "@/entities/radar/record";
import type { RadarInput } from "@/entities/radar/result";

/** Constructed recordings for the radar's rules: rows as the nightly job reads them back. */

export const DAY = 86_400_000;
export const NOW = Date.parse("2027-03-31T03:21:00Z");
/** The newest week ended when this day began: it is 22 to 28 March. */
const END = Date.parse("2027-03-29T00:00:00Z");
export const GATE = "gate/2";

/** Noon of a day of a week; week 0 is the newest, day 0 a week's last. */
export const at = (week: number, day = 0) =>
  new Date(END - (week * 7 + day) * DAY - DAY / 2).toISOString();

let n = 0;
/** A post as it is recorded when it is followed live, on the systems `on`. */
export const post = (
  outlet: string,
  week: number,
  on: readonly string[] = [],
  { day = 0, ...over }: Partial<RadarPost> & { day?: number } = {},
) => {
  const when = over.collectedAt ?? at(week, day);
  const row: RadarPost = {
    postId: `${outlet}|${n++}`,
    sourceId: outlet,
    outlet,
    status: "processed",
    collectedAt: when,
    publishedAt: when,
    dateBasis: "published",
    gateVersion: GATE,
    ownSearch: false,
    recordedAt: when,
    ageHours: 10,
    backfilled: false,
    ...over,
  };
  return { ...row, on };
};
export type Post = ReturnType<typeof post>;

/** One post a day from an outlet that is read all along, so that every day of the weeks is recorded. */
export const everyDay = (weeks: number, over: (week: number) => Partial<RadarPost> = () => ({})) =>
  Array.from({ length: weeks * 7 }, (_, i) => {
    const week = Math.floor(i / 7);
    return post("daily", week, [], { day: i % 7, ...over(week) });
  });

const { cyrillic: _, ...base } = SEED_DRONES[0]!;
export const entry = (id: string, over: Partial<Drone> = {}): Drone => ({
  ...base,
  id,
  name: id,
  aliases: [],
  specs: [],
  evolution: [],
  reportedEvents: [],
  operators: [],
  scope: "unmanned",
  createdAt: "2026-10-01T00:00:00.000Z",
  ...over,
});

/** An event that posts state. */
export const event = (
  kind: ReportedEvent["kind"],
  posts: readonly Pick<Post, "postId" | "outlet">[],
  over: Partial<ReportedEvent> = {},
): ReportedEvent => ({
  id: `${kind}-${n++}`,
  kind,
  sources: posts.map((p) => ({
    source: p.outlet,
    sourceId: p.postId,
    date: at(0),
    evidence: "quote",
  })) as ReportedEvent["sources"],
  ...over,
});

/** A range in km that a post states and the checks verified. */
export const says = (
  p: Pick<Post, "postId" | "outlet" | "publishedAt" | "collectedAt">,
  km: number,
  over: Partial<SpecClaim> = {},
): SpecClaim =>
  ({
    id: `c-${p.postId}`,
    value: km,
    raw: `${km} km`,
    sourceUnit: "km",
    sourceUnitBasis: "value_text",
    source: `${p.outlet} · https://${p.outlet}.example/1`,
    sourceId: p.postId,
    date: p.collectedAt,
    verification: { state: "verified", checks: [] },
    ...over,
  }) as unknown as SpecClaim;
export const range = (...claims: SpecClaim[]): SpecAttribute =>
  ({
    key: "range",
    label: "Range",
    semantic: "range.max",
    unit: "km",
    discoveredBy: "ai",
    claims,
  }) as SpecAttribute;

export const radarInput = (
  posts: readonly Post[],
  stored: readonly Drone[],
  over: Partial<RadarInput> = {},
): RadarInput => ({
  now: NOW,
  recorded: {
    posts: posts.map(({ on: _on, ...row }) => row),
    mentions: posts.flatMap((p) =>
      p.on.map((subject): RadarMention => ({
        postId: p.postId,
        subject,
        filed: true,
        late: false,
        writtenAt: p.recordedAt,
      })),
    ),
  },
  facts: new Map(),
  stored,
  queued: [],
  sources: [],
  waiting: { pending: 0, failed: 0 },
  gate: GATE,
  began: "2026-12-20T03:21:00.000Z",
  networks: new Map(),
  searches: { memory: new Map(), made: [], reports: new Map() },
  operators: [],
  shown: [],
  terms: { taxonomies: [], candidates: [] },
  wikidata: [],
  ...over,
});
