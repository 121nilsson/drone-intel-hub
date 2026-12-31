import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { SEED_DRONES } from "@/entities/drone/seed";
import type { Drone } from "@/entities/drone/types";
import type { ShownFigure } from "@/entities/radar/figures";
import type { RadarPost } from "@/entities/radar/record";
import type { MonitoredSource } from "@/entities/source/types";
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
/** A night of January, before there are eight weeks of dated parts. */
const EARLIER = 63 * DAY;
let end = END;
const at = (week: number) => new Date(end - week * 7 * DAY - DAY / 2).toISOString();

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
  const later = weeks === "judged";
  end = later ? END : END - EARLIER;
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
  // Four parties that state a range each, two and two of them against each other, and a part that
  // three outlets put on two more systems.
  const parties: Partial<MonitoredSource>[] = [
    { id: "maker", kind: "manufacturer", alignment: "UA" },
    { id: "ru", kind: "official", alignment: "RU" },
    { id: "ua", kind: "media", alignment: "UA" },
    { id: "free", kind: "analyst", alignment: "independent" },
  ];
  const said = parties.map((s) => post(s.id!, 0));
  const spread = ["a", "b", "c"].map((o) => post(o, 1));
  const engine = (of: RadarPost[]) =>
    of.map((p) => ({ part: "Engine", model: "TJ150", origin: "??", sourceId: p.postId }));
  const carried = [
    entry("before", { origin: "UA", components: engine([post("gone", 9)]) as never }),
    entry("said", {
      origin: "UA",
      manufacturer: "Another Maker",
      specs: [
        {
          key: "range",
          label: "Range",
          semantic: "range.max",
          unit: "km",
          discoveredBy: "ai",
          claims: said.map((p, i) => verified(p, 10 * 4 ** i)),
        },
      ] as never,
    }),
    entry("unsure", {
      origin: "UA",
      specs: [
        {
          key: "range",
          label: "Range",
          semantic: "range.max",
          unit: "km",
          discoveredBy: "ai",
          claims: [said[0]!, spread[0]!].map((p, i) => ({
            ...verified(p, 10 * 4 ** i),
            verification: { state: "uncertain", checks: [] },
          })),
        },
      ] as never,
    }),
    ...["s1", "s2"].map((id) =>
      entry(id, {
        origin: "IR",
        components: [{ ...engine([spread[0]!])[0], also: engine(spread.slice(1)) }] as never,
      }),
    ),
  ];
  const all = [
    ...posts,
    ...added,
    ...queued,
    ...joins,
    ...undated,
    ...quiet,
    ...risen,
    ...(weeks === "judged" ? daily : []),
    ...said,
    ...spread,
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
    now: later ? NOW : NOW - EARLIER,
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
      ...carried,
    ],
    queued: queued.map((p) => ({ name: "Skywolker", postId: p.postId })),
    sources: later ? (parties.map((s) => ({ ...s, name: s.id })) as never) : [],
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
    terms: {
      taxonomies: [],
      candidates: [
        {
          id: "propulsion/flapping",
          taxonomy: "propulsion",
          rawTerm: "flapping membranes",
          status: "candidate",
          occurrences: 2,
          firstSeen: at(0),
          lastSeen: at(0),
          sources: ["a", "b"].map((o) => ({
            source: `${o} · https://${o}.example/1`,
            seenAt: at(0),
          })),
        },
      ],
    },
    wikidata: [],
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

const SOMETIMES = ["moreThanUsual", "spreading", "newTerms"];

const RAISE =
  "The shape of a stored night has changed. Raise RESULT_VERSION in src/entities/radar/result.ts " +
  "once a night of the version before may be stored, then set the fingerprint here to the value received.";
const FINGERPRINT = "3b979fb484a985d1";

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
    // Nor does one of a first. Only the maker can be another than the entry's, and the sides here
    // are all confirmed.
    const never =
      /^((newEntries\.entries|firsts\.rows)\[\]\.checks\[\]\.(now|before)\b|whoSays\.(sides|official)\.rows\[\]\.(entryMaker|(one|other)\.why))/;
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
      // The parts that come when their data does, and the one that leaves then.
      ...Object.keys(night).filter((k) => !SOMETIMES.includes(k)),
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
      "whoSays.known",
      "whoSays.maker.rows.0.one",
      "spreading.rows.0.added",
      "figures.rows.0.semantic",
      "unread",
    ])
      expect(readRadarResult(without(path)), path).toBeNull();
    expect(readRadarResult({ ...night, version: RESULT_VERSION + 1 })).toBeNull();
    for (const raw of [null, undefined, "night", [], {}]) expect(readRadarResult(raw)).toBeNull();
  });
});
