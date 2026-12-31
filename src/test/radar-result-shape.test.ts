import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { SEED_DRONES } from "@/entities/drone/seed";
import type { Drone } from "@/entities/drone/types";
import type { ShownFigure } from "@/entities/radar/figures";
import type { RadarPost } from "@/entities/radar/record";
import { RESULT_VERSION, radarResult } from "@/entities/radar/result";
import { RESULT_SHAPE, readRadarResult } from "@/entities/radar/stored-result";

/**
 * A stored night outlives the code that made it. The page draws one only when it has everything the
 * page needs, and a change to the shape must come with a new version, or the nights of the version
 * before are drawn as if they were of this one.
 */

const DAY = 86_400_000;
const NOW = Date.parse("2027-03-31T03:21:00Z");
const END = Date.parse("2027-03-29T00:00:00Z");
const at = (week: number) => new Date(END - week * 7 * DAY - DAY / 2).toISOString();

let n = 0;
const post = (outlet: string, week: number, over: Partial<RadarPost> = {}): RadarPost => ({
  postId: `${outlet}|${n++}`,
  sourceId: outlet,
  outlet,
  status: "processed",
  collectedAt: at(week),
  publishedAt: at(week),
  dateBasis: "published",
  gateVersion: "gate/1",
  ownSearch: false,
  recordedAt: at(week),
  ageHours: 10,
  backfilled: false,
  ...over,
});
const entry = (id: string, over: Partial<Drone> = {}): Drone => ({
  ...SEED_DRONES[0]!,
  id,
  name: id,
  aliases: [],
  specs: [],
  evolution: [],
  createdAt: "2026-10-01T00:00:00.000Z",
  ...over,
});

/** Ten weeks with a post a day, so that the newest can be judged and the one before it too. */
const daily = Array.from({ length: 70 }, (_, i) =>
  post("a", 0, {
    collectedAt: new Date(END - i * DAY - DAY / 2).toISOString(),
    publishedAt: new Date(END - i * DAY - DAY / 2).toISOString(),
  }),
);
const verified = (p: RadarPost, km: number) => ({
  id: `c-${p.postId}`,
  value: km,
  raw: `${km} km`,
  sourceUnit: "km",
  sourceUnitBasis: "value_text",
  source: `${p.outlet} · https://${p.outlet}.example/1`,
  sourceId: p.postId,
  date: p.collectedAt,
  verification: { state: "verified", checks: [] },
});
const event = (kind: string, posts: RadarPost[], over = {}) => ({
  id: kind,
  kind,
  sources: posts.map((p) => ({ source: p.outlet, sourceId: p.postId, evidence: "quote" })),
  ...over,
});

/** A night with every part filled and every optional field there at least once. */
function fullNight(weeks: "judged" | "waiting") {
  const known: Partial<RadarPost> = { kind: "media", alignment: "UA", platform: "RSS" };
  const outlets: [string, Partial<RadarPost>][] = [
    ["a", known],
    ["b", { platform: "Telegram" }],
    ["c", {}],
  ];
  const posts = outlets.flatMap(([o, over]) => [0, 1, 2, 3, 4, 5].map((w) => post(o, w, over)));
  const added = outlets.map(([o, over]) => post(o, 0, over));
  const queued = [post("a", 0, known), post("b", 0, { platform: "Telegram" })];
  // An outlet read all along that names "old" for the first time, which puts it above its weeks.
  const joins = [0, 1, 2, 3, 4, 5].map((w) => post("d", w));
  const undated = [1, 2].map((w) => post("web", w, { dateBasis: "none" }));
  const quiet = ["a", "b", "c"].flatMap((o) => [1, 2, 3, 4, 5].map((w) => post(o, w)));
  const risen = [...outlets, ["d", {}] as const].map(([o, over]) => post(o, 0, over));
  const all = [
    ...posts,
    ...added,
    ...queued,
    ...joins,
    ...undated,
    ...quiet,
    ...risen,
    ...(weeks === "judged" ? daily : []),
    post("web", 0),
    post("new", 0),
  ];
  const [first, second] = risen as [RadarPost, RadarPost];
  const moved = entry("risen", {
    scope: "unmanned",
    reportedEvents: [
      event("unveiling", [posts[2]!]),
      event("strike", [first, second], { date: "2027-03-20" }),
    ] as never,
    specs: [
      {
        key: "range",
        label: "Range",
        semantic: "range.max",
        unit: "km",
        discoveredBy: "ai",
        claims: [verified(quiet[0]!, 50), verified(second, 160)],
      },
    ] as never,
  });
  const shown: ShownFigure[] = [{ night: "2027-03-30", rows: [] }];
  const filed = (of: RadarPost[], subject: string) =>
    of.map((p) => ({ postId: p.postId, subject, filed: true, late: false, writtenAt: at(0) }));
  return radarResult({
    now: NOW,
    recorded: {
      posts: all,
      mentions: [
        ...filed([...posts, ...added, joins[0]!], "old"),
        ...filed(added, "Skywalkar"),
        ...filed(quiet, "quiet"),
        ...filed(risen, "risen"),
      ],
    },
    facts: new Map(all.map((p) => [p.postId, { reader: "v1" }])),
    stored: [
      entry("old"),
      entry("Skywalker"),
      entry("Skywalkar", { createdAt: at(0) }),
      entry("quiet"),
      moved,
    ],
    queued: queued.map((p) => ({ name: "Skywolker", postId: p.postId })),
    sources: [],
    waiting: { pending: 1, failed: 1 },
    gate: "gate/1",
    began: "2026-12-31T03:21:00.000Z",
    networks: new Map(),
    searches: {
      memory: new Map(),
      made: [{ droneId: "old", at: at(0), kept: 0, outcome: "nothing" }],
      reports: new Map([["old", { posts: 9, outlets: 3 }]]),
    } as never,
    operators: [],
    shown,
  });
}

/** Where a value has its keys: "strip.weeks[].from". */
function keysOf(value: unknown, path = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((v) => keysOf(v, `${path}[]`));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([k, v]) => {
    const at = path ? `${path}.${k}` : k;
    return [at, ...keysOf(v, at)];
  });
}
type JsonSchema = {
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
};
function keysOfShape(s: JsonSchema, path = ""): string[] {
  return [
    ...Object.entries(s.properties ?? {}).flatMap(([k, v]) => {
      const at = path ? `${path}.${k}` : k;
      return [at, ...keysOfShape(v, at)];
    }),
    ...(s.items ? keysOfShape(s.items, `${path}[]`) : []),
    ...[...(s.anyOf ?? []), ...(s.oneOf ?? [])].flatMap((o) => keysOfShape(o, path)),
  ];
}
const sorted = (keys: string[]) => [...new Set(keys)].sort();

const RAISE =
  "The shape of a stored night has changed. Raise RESULT_VERSION in src/entities/radar/result.ts " +
  "once a night of the version before may be stored, then set the fingerprint here to the value received.";
const FINGERPRINT = "f23b7f077067280d";

describe("a stored night", () => {
  const stored = (weeks: "judged" | "waiting") =>
    JSON.parse(JSON.stringify(fullNight(weeks))) as Record<string, unknown>;
  const night = stored("judged");
  // One night cannot have both the verdict and the promise of it.
  const keys = sorted([...keysOf(night), ...keysOf(stored("waiting"))]);

  it("has the verdict or the promise of it, never both", () => {
    const ids = (n: Record<string, unknown>) =>
      (n["promises"] as { id: string }[]).map((p) => p.id);
    expect(night["moreThanUsual"]).toBeDefined();
    expect(ids(night)).not.toContain("more_than_usual");
    const waiting = stored("waiting");
    expect(waiting["moreThanUsual"]).toBeUndefined();
    expect(ids(waiting)).toContain("more_than_usual");
    expect(readRadarResult(waiting)).toEqual(waiting);
  });

  it("is read back as it was written", () => {
    expect(RESULT_SHAPE.safeParse(night).error?.issues ?? []).toEqual([]);
    expect(readRadarResult(night)).toEqual(night);
  });

  it("has the keys its reader asks for, all of them and no other", () => {
    const shape = z.toJSONSchema(RESULT_SHAPE, { unrepresentable: "any" }) as JsonSchema;
    // A new entry is compared with no week, so none of its checks holds two shares.
    // Nor does one of a first.
    const never = /^(newEntries\.entries|firsts\.rows)\[\]\.checks\[\]\.(now|before)\b/;
    const asked = keysOfShape(shape).filter((k) => !never.test(k));
    expect(keys, RAISE).toEqual(sorted(asked));
  });

  it("changes its shape only with its version", () => {
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([RESULT_VERSION, keys]))
      .digest("hex")
      .slice(0, 16);
    expect(fingerprint, RAISE).toBe(FINGERPRINT);
  });

  it("is none when a part the page needs is missing, whatever its version says", () => {
    const without = (path: string) => {
      const copy = structuredClone(night);
      const keys = path.split(".");
      const last = keys.pop()!;
      let on = copy as Record<string, never>;
      for (const k of keys) on = on[k]!;
      delete on[last];
      return copy;
    };
    for (const path of [
      // The verdict is the one part a night may lack.
      ...Object.keys(night).filter((k) => k !== "moreThanUsual"),
      // What a night of version 1 lacked on 31 December 2026, and the page threw on.
      "mostReported.above",
      "mostReported.rows.0.steady",
      "mostReported.rows.0.weekly",
      "strip.changes",
      "strip.weeks.0",
      "newEntries.entries.0.checks",
      "gaps.rows.0.searches",
      "gaps.attention",
      "firsts.rows.0.firsts",
      "figures.proof",
      "figures.rows.0.claims",
      "moreThanUsual.rows.0.usual",
    ])
      expect(readRadarResult(without(path)), path).toBeNull();
    expect(readRadarResult({ ...night, version: RESULT_VERSION + 1 })).toBeNull();
    for (const raw of [null, undefined, "night", [], {}]) expect(readRadarResult(raw)).toBeNull();
  });
});
