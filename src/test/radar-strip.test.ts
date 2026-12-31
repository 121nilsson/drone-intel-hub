import { describe, expect, it } from "vitest";
import type { RadarPost } from "@/entities/radar/record";
import type { PostFacts } from "@/entities/radar/reports";
import { collectionStrip, droppedShare, type StripInput } from "@/entities/radar/strip";

/** The strip must show a change in what we read as one: a new source, a new gate, a day down. */

const DAY = 86_400_000;
const NOW = Date.parse("2027-03-31T03:21:00Z");
/** The newest week ended when this day began: it is 22 to 28 March. */
const END = Date.parse("2027-03-29T00:00:00Z");
/** Noon, so many days before the end of the newest week; negative for the days after it. */
const daysBeforeEnd = (n: number) => new Date(END - n * DAY + DAY / 2).toISOString();
const inWeek = (week: number) => daysBeforeEnd(week * 7 + 3);

let n = 0;
const post = (over: Partial<RadarPost> = {}): RadarPost => ({
  postId: `p${n++}`,
  sourceId: "steady",
  outlet: "steady",
  status: "processed",
  collectedAt: inWeek(0),
  dateBasis: "published",
  ownSearch: false,
  gateVersion: "gate/1",
  recordedAt: inWeek(0),
  ageHours: 10,
  backfilled: false,
  ...over,
});
const strip = (posts: RadarPost[], over: Partial<StripInput> = {}) =>
  collectionStrip({
    now: NOW,
    posts,
    facts: new Map<string, PostFacts>(),
    createdAt: [],
    sources: [{ id: "steady", name: "Steady", platform: "RSS" }],
    waiting: { pending: 0, failed: 0 },
    gate: "gate/1",
    began: "2026-12-31T03:21:00.000Z",
    ...over,
  });
/** A post of the steady source on every day from the oldest one to yesterday. */
const everyDay = (days: number, over: (i: number) => Partial<RadarPost> = () => ({})) =>
  Array.from({ length: days }, (_, i) =>
    post({ collectedAt: daysBeforeEnd(days - 2 - i), ...over(days - 2 - i) }),
  );

describe("sources on the strip", () => {
  const weeks = (sourceId: string, of: number[]) =>
    of.map((w) => post({ sourceId, outlet: sourceId, collectedAt: inWeek(w) }));

  it("names one that is new, came back, paused, fell silent or started after the week", () => {
    const s = strip([
      ...weeks("steady", [0, 1, 2, 3, 4, 5, 6]),
      ...weeks("new", [0]),
      ...weeks("back", [0, 6]),
      ...weeks("silent", [1, 2, 4]),
      ...weeks("rare", [3]),
      post({ sourceId: "repaired", collectedAt: daysBeforeEnd(0) }),
      ...weeks("paused", [2]),
      post({ sourceId: "paused", collectedAt: daysBeforeEnd(0) }),
      ...weeks("rested", [6]),
      post({ sourceId: "rested", collectedAt: daysBeforeEnd(0) }),
    ]);
    expect(Object.fromEntries(s.sources.map((x) => [x.id, x.change]))).toEqual({
      steady: undefined,
      new: "new",
      back: "back",
      silent: "silent",
      rare: undefined,
      repaired: "after",
      paused: "paused",
      rested: "paused",
    });
    expect(s.sources.find((x) => x.id === "silent")).toMatchObject({
      week: 0,
      before: [1, 1, 0, 1],
    });
    expect(s.sources.find((x) => x.id === "repaired")).toMatchObject({ week: 0, since: 1 });
    expect(s.weeks[0]!.sources).toBe(3);
  });

  it("names one whose posts began to carry a date, in the week or since", () => {
    const undated = (sourceId: string) =>
      weeks(sourceId, [0, 1, 2]).map((p) => ({ ...p, dateBasis: "none" as const }));
    const s = strip([
      ...undated("never"),
      ...undated("week"),
      ...weeks("week", [0]),
      ...undated("since"),
      post({ sourceId: "since", collectedAt: daysBeforeEnd(0) }),
      ...undated("mixed"),
      ...weeks("mixed", [0, 3]),
      ...weeks("new", [0]),
    ]);
    expect(
      s.sources
        .filter((x) => x.datesBegan)
        .map((x) => x.id)
        .sort(),
    ).toEqual(["since", "week"]);
  });

  it("does not call our own search a source, and counts its posts apart", () => {
    const s = strip([post(), post({ sourceId: "gap-x", ownSearch: true })]);
    expect(s.sources.map((x) => x.id)).toEqual(["steady"]);
    expect(s.weeks[0]).toMatchObject({ collected: 2, sources: 1, ownSearch: 1 });
  });
});

describe("weeks and days on the strip", () => {
  it("shows a gate change after the week on its day, and not in the week", () => {
    const judged = (dropped: number, collectedAt: string, gateVersion: string) =>
      Array.from({ length: 10 }, (_, i) =>
        post({ collectedAt, gateVersion, status: i < dropped ? "irrelevant" : "processed" }),
      );
    const s = strip([
      ...judged(2, inWeek(1), "gate/1"),
      ...judged(2, inWeek(0), "gate/1"),
      ...judged(4, daysBeforeEnd(-1), "gate/2"),
    ]);
    expect(droppedShare(s.weeks[0]!)).toBe(0.2);
    expect(s.weeks[0]!.gates).toEqual([{ version: "gate/1", posts: 10 }]);
    const last = s.days.at(-1)!;
    expect(last).toMatchObject({ day: "2027-03-30", inWeek: false });
    expect(droppedShare(last)).toBe(0.4);
    expect(droppedShare(s.days[0]!)).toBeUndefined();
    // Later than the constants: read off the posts, on the day the first one carried it.
    expect(s.changes.at(-1)).toMatchObject({
      day: "2027-03-30",
      about: "filter",
      did: "the relevance filter changed to version 2",
    });
    expect(strip(judged(2, inWeek(0), "gate/2")).changes.map((c) => [c.day, c.about])).toEqual([
      ["2026-12-11", "filter"],
      ["2026-12-30", "filter"],
      ["2026-12-31", "dates"],
    ]);
  });

  it("counts copies, undated posts, fallback readings, new entries and days without a post", () => {
    const degraded = post();
    const s = strip(
      [
        degraded,
        post({ status: "duplicate" }),
        post({ dateBasis: "none" }),
        post({ dateBasis: "collection" }),
        post({ dateBasis: "unstamped" }),
      ],
      {
        facts: new Map([[degraded.postId, { reader: "v10", degraded: true }]]),
        createdAt: [inWeek(0), inWeek(1), daysBeforeEnd(-1)],
        waiting: { pending: 3, failed: 1 },
      },
    );
    expect(s.weeks[0]).toMatchObject({
      collected: 5,
      analysed: 4,
      copies: 1,
      undated: 2,
      unsureDate: 1,
      degraded: 1,
      newEntries: 1,
      emptyDays: 6,
      readers: [
        { version: null, posts: 3 },
        { version: "v10", posts: 1 },
      ],
    });
    expect(s.waiting).toEqual({ pending: 3, failed: 1 });
  });

  it("has a week only where the archive has all of it, thirteen at most", () => {
    expect(strip([post({ collectedAt: inWeek(4) })]).weeks).toHaveLength(4);
    expect(strip(everyDay(200)).weeks).toHaveLength(13);
    expect(strip([]).weeks).toHaveLength(1);
  });
});

describe("the recorded weeks a verdict waits for", () => {
  it("count a week when all of it was recorded under today's gate", () => {
    const { recordedWeeks, weeks } = strip(everyDay(7 * 3 + 2));
    expect(recordedWeeks).toEqual({
      have: 3,
      need: 8,
      gate: "gate/1",
      began: "2026-12-31",
      since: "2027-03-08",
      // Eight weeks from 8 March end when 3 May begins, and that week is counted two days later.
      ready: "2027-05-05",
    });
    expect(weeks.map((w) => w.recorded)).toEqual([true, true, true]);
    expect(strip(everyDay(7 * 8 + 2)).recordedWeeks).toMatchObject({
      have: 8,
      ready: "2027-03-31",
    });
  });

  it("say the same day on the first night as on the second", () => {
    /** The archive as the first run on NOW records it. */
    const first = everyDay(20, () => ({ backfilled: true }));
    const began = new Date(NOW).toISOString();
    const night = strip(first, { began }).recordedWeeks;
    const live = [
      post({ collectedAt: "2027-03-31T12:00:00.000Z" }),
      post({ collectedAt: "2027-04-01T01:00:00.000Z" }),
    ];
    const next = strip([...first, ...live], { began, now: NOW + DAY }).recordedWeeks;
    expect(night).toMatchObject({ since: "2027-04-01", ready: next.ready });
    // Eight weeks from 1 April end when 27 May begins, and are counted two days later.
    expect(next).toMatchObject({ since: "2027-04-01", ready: "2027-05-29" });
  });

  it("never count one from the first run, of another gate, or with a day down", () => {
    const have = (over: (i: number) => Partial<RadarPost>) =>
      strip(everyDay(7 * 3 + 2, over)).recordedWeeks.have;
    const inMiddle = (i: number) => i === 10;
    expect(have((i) => (inMiddle(i) ? { backfilled: true } : {}))).toBe(2);
    expect(have((i) => (inMiddle(i) ? { gateVersion: "gate/0" } : {}))).toBe(2);
    expect(have((i) => (inMiddle(i) ? { status: "duplicate" } : {}))).toBe(2);
    expect(have(() => ({ backfilled: true }))).toBe(0);
  });

  it("are not lost to one post that was let past the gate and has no version", () => {
    const { gateVersion: _, ...unstamped } = post({ collectedAt: inWeek(0) });
    const day = Array.from({ length: 20 }, () => post({ collectedAt: inWeek(0) }));
    expect(strip([...everyDay(9), ...day, unstamped]).recordedWeeks.have).toBe(1);
  });
});
