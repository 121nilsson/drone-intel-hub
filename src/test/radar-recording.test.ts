import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { SEED_DRONES } from "@/entities/drone/seed";
import type { Drone } from "@/entities/drone/types";
import { besideLevel, splitByLevel, subjectsToday } from "@/entities/radar/read";
import { dateBasis, lateMentions, recordOf, type ArchivedPost } from "@/entities/radar/record";
import { weekDays, weekOf, weeksEnd } from "@/entities/radar/weeks";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import { AUTONOMY_SWITCHES } from "@/shared/infra/autonomy/switches.server";
import { nullRadarRepo } from "@/shared/infra/null-repos/radar";
import { runRadarScan as scanRadar } from "@/shared/infra/radar/scan.server";
import { setServerServices } from "@/shared/infra/server-services.server";
import { radarOutcome } from "@/shared/infra/task-runs.server";
import { memoryRadar, type Archive } from "./radar-helpers";

/** The recording alone: there is no catalogue here, so the night's result fails, and at once. */
const runRadarScan = (opts: NonNullable<Parameters<typeof scanRadar>[0]>) =>
  scanRadar({ waits: [], ...opts });

const FIRST_NIGHT = Date.parse("2026-12-31T03:21:00Z");
const DAY = 86_400_000;
const nightAfter = (n: number) => FIRST_NIGHT + n * DAY;

const post = (id: string, over: Partial<RawDispatch> = {}): RawDispatch => ({
  id,
  sourceId: "s",
  sourceName: "Outlet (War)",
  externalId: id,
  url: `https://example.com/${id}`,
  text: "text",
  createdAt: "2026-12-30T10:00:00.000Z",
  publishedAt: "2026-12-30T09:00:00.000Z",
  processedAt: "2026-12-30T10:05:00.000Z",
  status: "processed",
  outcome: "auto-merged",
  ...over,
});
const entry = (id: string, over: Partial<Drone> = {}): Drone => ({
  ...SEED_DRONES[0]!,
  id,
  name: id,
  ...over,
});

let archive: Archive;
let radar: ReturnType<typeof memoryRadar>;
const start = (posts: RawDispatch[], more: Partial<Archive> = {}) => {
  archive = {
    posts,
    candidates: [],
    sources: [{ id: "s", platform: "RSS", kind: "media", alignment: "UA" }],
    ...more,
  };
  radar = memoryRadar(archive);
  setServerServices({ radar: radar.repo });
};
const snapshot = () => structuredClone([[...radar.posts], [...radar.mentions]]);

beforeEach(() => vi.stubEnv(AUTONOMY_SWITCHES.radar_scan.env, ""));
afterEach(() => {
  setServerServices(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a post that cannot be recorded", () => {
  const typo = "Tue, 22 Dec 20226 08:26:27 +0000";

  it("is recorded without its date when that cannot be one, and stops nothing on any night", async () => {
    start([post("a", { publishedAt: typo }), post("b"), post("c", { publishedAt: "0202-12-22" })]);
    const first = await runRadarScan({ now: FIRST_NIGHT, batch: 1 });
    expect(first).toMatchObject({ posts: 3, refused: 0 });
    archive.posts.push(post("d"));
    expect(await runRadarScan({ now: nightAfter(1), batch: 1 })).toMatchObject({ posts: 1 });
    for (const id of ["a", "c"]) {
      expect(radar.posts.get(id)!.dateBasis).toBe("none");
      expect(radar.posts.get(id)).not.toHaveProperty("publishedAt");
    }
    // The rest of the row is what it would have been.
    const { publishedAt: _, ...dated } = radar.posts.get("b")!;
    expect(radar.posts.get("a")).toEqual({ ...dated, postId: "a", dateBasis: "none" });
  });

  it("keeps a date that is only old or a little ahead", () => {
    for (const at of ["1999-05-01T10:00:00Z", "2031-01-01T00:00:00Z"])
      expect(dateBasis(at, "source_published")).toBe("published");
  });

  for (const batch of [1, 10])
    it(`costs no other post its row in batches of ${batch}, and is named in an alert each night`, async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      start([post("a"), post("b"), post("c")]);
      radar.refuses.add("a");
      const first = await runRadarScan({ now: FIRST_NIGHT, batch });
      expect(first).toMatchObject({ posts: 2, refused: 1 });
      expect(first.reason).toMatch(/1 post\(s\) could not be recorded/);
      expect(first.alert).toMatch(/could not be recorded: a \(refused a\)/);
      expect(radarOutcome(first)).toMatchObject({ status: "alert" });
      archive.posts.push(post("d"));
      const next = await runRadarScan({ now: nightAfter(1), batch });
      expect(next).toMatchObject({ posts: 1, refused: 1 });
      expect([...radar.posts.keys()]).toEqual(["b", "c", "d"]);
      radar.refuses.clear();
      const last = await runRadarScan({ now: nightAfter(2), batch });
      expect(last).toMatchObject({ posts: 1, refused: 0 });
    });

  it("costs neither the posts nor other late mentions when it is a late mention", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    start([post("a", { outcome: "queued" }), post("b", { outcome: "queued" })]);
    await runRadarScan({ now: FIRST_NIGHT });
    for (const id of ["a", "b"])
      archive.candidates.push({ id, dispatchId: id, status: "merged", resolvedInto: "x" });
    archive.posts.push(post("c"));
    radar.refuses.add("a");
    const night = await runRadarScan({ now: nightAfter(1) });
    expect(night).toMatchObject({ posts: 1, late: 1 });
    expect(night.alert).toMatch(/1 late mention\(s\) could not be added, by post: a/);
    expect(radar.mentionsOf("b")).toHaveLength(1);
    radar.repo.tiedSince = async () => Promise.reject(new Error("too slow"));
    archive.posts.push(post("d"));
    const unread = await runRadarScan({ now: nightAfter(2) });
    expect(unread).toMatchObject({ posts: 1, late: 0 });
    expect(unread.alert).toMatch(/late mentions could not be read or added \(too slow\)/);
  });
});

describe("what a night records", () => {
  it("writes a judged post once, with its source as it is that night", async () => {
    start([post("a", { droneIds: ["x"], gateVersion: "gate/1" })]);
    const r = await runRadarScan({ now: FIRST_NIGHT });
    expect(r).toMatchObject({ ran: true, posts: 1, mentions: 1, late: 0, waiting: 0 });
    expect(radar.posts.get("a")).toEqual({
      postId: "a",
      sourceId: "s",
      outlet: "outlet",
      platform: "RSS",
      kind: "media",
      alignment: "UA",
      status: "processed",
      collectedAt: "2026-12-30T10:00:00.000Z",
      publishedAt: "2026-12-30T09:00:00.000Z",
      dateBasis: "unstamped",
      gateVersion: "gate/1",
      ownSearch: false,
      judgedAt: "2026-12-30T10:05:00.000Z",
      recordedAt: "2026-12-31T03:21:00.000Z",
      ageHours: 17.35,
      backfilled: true,
    });
    archive.sources[0]!.alignment = "RU";
    await runRadarScan({ now: nightAfter(1) });
    expect(radar.posts.get("a")!.alignment).toBe("UA");
  });

  it("records dropped posts and copies too, a copy with what it repeats", async () => {
    start([
      post("dropped", { status: "irrelevant" }),
      post("copy", { status: "duplicate", duplicateOf: "a" }),
    ]);
    await runRadarScan({ now: FIRST_NIGHT });
    expect(radar.posts.get("dropped")!.status).toBe("irrelevant");
    expect(radar.posts.get("copy")).toMatchObject({ status: "duplicate", duplicateOf: "a" });
  });

  it("changes nothing in a second run", async () => {
    start([post("a", { droneIds: ["x"] }), post("b")]);
    await runRadarScan({ now: FIRST_NIGHT });
    const before = snapshot();
    const again = await runRadarScan({ now: nightAfter(1) });
    expect(again).toMatchObject({ ran: true, posts: 0, mentions: 0, late: 0 });
    expect(snapshot()).toEqual(before);
  });

  it("goes through an archive larger than one batch, each post once", async () => {
    start(Array.from({ length: 7 }, (_, i) => post(`p${i}`)));
    expect(await runRadarScan({ now: FIRST_NIGHT, batch: 3 })).toMatchObject({ posts: 7 });
    expect(radar.pages).toEqual([3, 3, 1, 0]);
  });

  it("does not read a post for ever that the store does not take", async () => {
    start([post("a"), post("b")]);
    radar.repo.record = async () => ({ posts: 0, mentions: 0, backfilled: 0 });
    expect(await runRadarScan({ now: FIRST_NIGHT, batch: 1 })).toMatchObject({ posts: 0 });
  });

  it("records nothing while its switch is off, or without a database", async () => {
    start([post("a", { droneIds: ["x"] })]);
    vi.stubEnv(AUTONOMY_SWITCHES.radar_scan.env, "off");
    const off = await runRadarScan({ now: FIRST_NIGHT });
    expect(off.ran).toBe(false);
    // What the job history reads a switched-off run from.
    expect(off.reason).toMatch(/\boff$/);
    expect(radar.pages).toEqual([]);
    expect(radar.posts.size + radar.mentions.size).toBe(0);
    vi.stubEnv(AUTONOMY_SWITCHES.radar_scan.env, "");
    setServerServices({ radar: nullRadarRepo });
    expect((await runRadarScan({ now: FIRST_NIGHT })).ran).toBe(false);
  });
});

describe("a post that waits", () => {
  it("is counted, and recorded with its age when it has been judged", async () => {
    const waits = post("a", { status: "pending" });
    delete waits.processedAt;
    start([waits, post("b", { status: "failed" }), post("c")]);
    expect(await runRadarScan({ now: FIRST_NIGHT })).toMatchObject({ posts: 1, waiting: 2 });
    expect(radar.posts.has("a")).toBe(false);

    const judgedAt = new Date(nightAfter(2)).toISOString();
    Object.assign(waits, { status: "processed", processedAt: judgedAt, droneIds: ["x"] });
    expect(await runRadarScan({ now: nightAfter(3) })).toMatchObject({ posts: 1, waiting: 1 });
    // 17.35 hours old on the first night, three nights before. It is no backfill: it was read now.
    expect(radar.posts.get("a")).toMatchObject({ ageHours: 89.35, judgedAt, backfilled: false });
    expect(radar.mentionsOf("a")).toMatchObject([{ subject: "x", late: false }]);
  });

  it("has no row of its own to give", () => {
    const at = { now: "2026-12-31T03:21:00.000Z", began: "2026-12-31T03:21:00.000Z" };
    const waits = { ...archived("a"), status: "pending" as const };
    expect(recordOf(waits, at)).toBeUndefined();
    expect(recordOf({ ...waits, status: "failed" }, at)).toBeUndefined();
  });
});

describe("the first run", () => {
  it("marks what was judged before the recording, also when a run that stopped halfway is taken up again", async () => {
    start([post("a"), post("b"), post("c")]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { record, recordingBegan } = radar.repo;
    let calls = 0;
    const gone = async () => Promise.reject(new Error("connection lost"));
    radar.repo.record = async (rows) => {
      if (++calls < 2) return record(rows);
      // Nothing is answered from here on, so this is not one post's fault.
      radar.repo.recordingBegan = gone;
      return gone();
    };
    await expect(runRadarScan({ now: FIRST_NIGHT, batch: 1 })).rejects.toThrow("connection lost");
    archive.posts.push(
      post("d", { createdAt: "2026-12-31T08:00:00.000Z", processedAt: "2026-12-31T08:05:00.000Z" }),
    );
    Object.assign(radar.repo, { record, recordingBegan });
    expect(await runRadarScan({ now: nightAfter(1) })).toMatchObject({ posts: 3, backfilled: 2 });
    expect([...radar.posts.values()].map((p) => [p.postId, p.backfilled])).toEqual([
      ["a", true],
      ["b", true],
      ["c", true],
      ["d", false],
    ]);
  });
});

describe("how an old post is told from a new one", () => {
  const at = { now: "2027-01-01T03:21:00.000Z", began: "2026-12-31T03:21:00.000Z" };
  const row = (over: Partial<ArchivedPost>) => recordOf({ ...archived("a"), ...over }, at)!.post;

  it("marks one collected more than 48 hours before the recording, whenever it was judged", () => {
    const judgedAt = "2026-12-31T20:00:00.000Z";
    const backfilled = (collectedAt: string) => row({ collectedAt, judgedAt }).backfilled;
    expect(backfilled("2026-11-12T10:00:00.000Z")).toBe(true);
    expect(backfilled("2026-12-29T03:20:59.000Z")).toBe(true);
    expect(backfilled("2026-12-29T03:21:00.000Z")).toBe(false);
    expect(backfilled("2026-12-30T10:00:00.000Z")).toBe(false);
  });

  it("does not take a date that a stored page was given later for one it was read with", () => {
    const later = row({ datedLater: true });
    expect(later.dateBasis).toBe("none");
    expect(later).not.toHaveProperty("publishedAt");
    expect(row({ semantics: "source_published" }).dateBasis).toBe("published");
  });

  it("counts as recorded from the archive only what this run wrote", async () => {
    start([post("a"), post("b")]);
    // Another process wrote a first.
    const { record } = radar.repo;
    radar.repo.record = async (rows) => {
      radar.repo.record = record;
      await record(rows.slice(0, 1));
      return record(rows);
    };
    expect(await runRadarScan({ now: FIRST_NIGHT })).toMatchObject({ posts: 1, backfilled: 1 });
  });
});

describe("the systems of a post", () => {
  it("keeps them as they were when a re-read files the post elsewhere", async () => {
    const d = post("a", { droneIds: ["x", "y"] });
    start([d]);
    await runRadarScan({ now: FIRST_NIGHT });
    const before = snapshot();
    // Waiting to be read again, then read without y: neither moves a row.
    Object.assign(d, { status: "pending", reanalyze: true });
    expect(await runRadarScan({ now: nightAfter(1) })).toMatchObject({ waiting: 0 });
    Object.assign(d, { status: "irrelevant", droneIds: [], processedAt: "2027-01-01T10:00:00Z" });
    await runRadarScan({ now: nightAfter(2) });
    expect(snapshot()).toEqual(before);
    // What the new reading finds beside them is added, marked as late.
    Object.assign(d, { status: "processed", droneIds: ["z"] });
    expect(await runRadarScan({ now: nightAfter(3) })).toMatchObject({ posts: 0, late: 1 });
    expect(radar.mentionsOf("a").map((m) => [m.subject, m.late])).toEqual([
      ["x", false],
      ["y", false],
      ["z", true],
    ]);
  });

  it("gets one late mention for a reading the queue files days later", async () => {
    start([post("a", { outcome: "queued" })], {
      candidates: [{ id: "c", dispatchId: "a", status: "pending" }],
    });
    await runRadarScan({ now: FIRST_NIGHT });
    expect(radar.mentions.size).toBe(0);
    const row = structuredClone(radar.posts.get("a"));
    archive.candidates[0] = { id: "c", dispatchId: "a", status: "promoted", resolvedInto: "new" };
    expect(await runRadarScan({ now: nightAfter(3) })).toMatchObject({ posts: 0, late: 1 });
    expect(await runRadarScan({ now: nightAfter(4) })).toMatchObject({ late: 0 });
    expect(radar.mentionsOf("a")).toEqual([
      {
        postId: "a",
        subject: "new",
        filed: true,
        late: true,
        writtenAt: new Date(nightAfter(3)).toISOString(),
      },
    ]);
    expect(radar.posts.get("a")).toEqual(row);
  });

  it("says which entries the post was filed on and which a reading only matched", () => {
    const at = { now: "2026-12-31T03:21:00.000Z", began: "2026-12-31T03:21:00.000Z" };
    const filed = (over: Partial<ArchivedPost>) =>
      recordOf({ ...archived("a"), ...over }, at)!.mentions.map((m) => [m.subject, m.filed]);
    expect(filed({ outcome: "auto-discarded", droneIds: ["x"] })).toEqual([["x", false]]);
    expect(filed({ outcome: "queued", droneIds: ["x"], filedOn: ["x", "y"] })).toEqual([
      ["x", true],
      ["y", true],
    ]);
    // Older candidates cannot be found from their post; the post's own outcome says it was filed.
    expect(filed({ outcome: "auto-promoted", droneIds: ["x", "x"] })).toEqual([["x", true]]);
  });

  it("adds the filing of an entry the post was only matched to, once, and keeps the match", async () => {
    const queued = post("a", { outcome: "queued", droneIds: ["x"] });
    start([queued]);
    await runRadarScan({ now: FIRST_NIGHT });
    archive.candidates.push({ id: "c", dispatchId: "a", status: "merged", resolvedInto: "x" });
    expect((await runRadarScan({ now: nightAfter(1) })).late).toBe(1);
    expect((await runRadarScan({ now: nightAfter(2) })).late).toBe(0);
    expect(radar.mentionsOf("a").map((m) => [m.subject, m.filed, m.late])).toEqual([
      ["x", false, false],
      ["x", true, true],
    ]);
  });

  it("adds nothing late for an entry that has its mention or is gone from the post", () => {
    const links = { id: "a", droneIds: ["x"], filedOn: ["x"] };
    expect(lateMentions(links, ["x", "gone"], "2026-12-31T03:21:00.000Z")).toEqual([]);
  });

  it("counts a post once for two entries that have been merged since", async () => {
    start([post("a", { droneIds: ["keeper", "donor"] }), post("b", { droneIds: ["donor"] })]);
    await runRadarScan({ now: FIRST_NIGHT });
    const mentions = [...radar.mentions.values()];
    expect(mentions).toHaveLength(3);
    const today = (stored: Drone[]) =>
      [...subjectsToday(mentions, stored)].map(([id, s]) => [id, s.map((x) => x.id)]);
    expect(today([entry("keeper"), entry("donor")])).toEqual([
      ["a", ["keeper", "donor"]],
      ["b", ["donor"]],
    ]);
    expect(today([entry("keeper"), entry("donor", { mergedInto: "keeper" })])).toEqual([
      ["a", ["keeper"]],
      ["b", ["keeper"]],
    ]);
  });

  it("calls a merged system late only when every mention of it was", () => {
    const stored = [entry("keeper"), entry("donor", { mergedInto: "keeper" })];
    const m = (subject: string, late: boolean, filed: boolean) => ({
      postId: "a",
      subject,
      late,
      filed,
    });
    const read = (...rows: ReturnType<typeof m>[]) => subjectsToday(rows, stored).get("a");
    expect(read(m("donor", true, true), m("keeper", false, false))).toEqual([
      { id: "keeper", filed: true, late: false },
    ]);
    expect(read(m("donor", true, true), m("keeper", true, false))![0]!.late).toBe(true);
    // An entry deleted from the catalogue keeps the id it was filed under.
    expect(read(m("deleted", false, true))![0]!.id).toBe("deleted");
  });
});

describe("what counts in a level", () => {
  it("records a post collected five days late and counts it beside the level", async () => {
    start([post("late", { publishedAt: "2026-12-25T10:00:00.000Z" }), post("live")]);
    await runRadarScan({ now: FIRST_NIGHT });
    const { counted, beside } = splitByLevel([...radar.posts.values()]);
    expect(counted.map((p) => p.postId)).toEqual(["live"]);
    expect(beside.not_live.map((p) => p.postId)).toEqual(["late"]);
  });

  it("records a Web page without a date as having none", async () => {
    const page = post("web", { sourceId: "w" });
    delete page.publishedAt;
    start([page], { sources: [{ id: "w", platform: "Web" }] });
    await runRadarScan({ now: FIRST_NIGHT });
    const row = radar.posts.get("web")!;
    expect(row).toMatchObject({ dateBasis: "none", platform: "Web" });
    expect(row).not.toHaveProperty("publishedAt");
    expect(besideLevel(row)).toBe("no_date");
  });

  it("records a page our own search fetched and keeps it out of a level", async () => {
    const collectedBy = { loop: "gap" as const, target: "t", query: "q", at: "2026-12-30" };
    start([post("own", { sourceId: "gap-host", collectedBy })]);
    await runRadarScan({ now: FIRST_NIGHT });
    const row = radar.posts.get("own")!;
    expect(row).toMatchObject({ ownSearch: true, platform: "Web" });
    expect(splitByLevel([row])).toMatchObject({ counted: [], beside: { own_search: [row] } });
  });

  it("knows a publication time from the collector's own clock", () => {
    const at = "Tue, 22 Dec 2026 08:26:27 +0000";
    expect(dateBasis(at, "source_published")).toBe("published");
    expect(dateBasis(at, "author_declared_created")).toBe("declared");
    expect(dateBasis(at, undefined)).toBe("unstamped");
    expect(dateBasis(at, "unknown")).toBe("unstamped");
    expect(dateBasis(at, "collection_time")).toBe("collection");
    expect(dateBasis("not a date", "source_published")).toBe("none");
    const now = "2026-12-31T03:21:00.000Z";
    const clocked = recordOf(
      { ...archived("a"), semantics: "collection_time" },
      { now, began: now },
    )!.post;
    expect(clocked).not.toHaveProperty("publishedAt");
    expect(besideLevel(clocked)).toBe("no_date");
  });

  it("counts up to 48 hours on either side of publication", () => {
    const collected = "2026-12-30T10:00:00.000Z";
    const at = (publishedAt: string) =>
      besideLevel({
        ownSearch: false,
        dateBasis: "published",
        publishedAt,
        collectedAt: collected,
      });
    expect(at("2026-12-28T10:00:00.000Z")).toBeUndefined();
    expect(at("2026-12-28T09:59:59.000Z")).toBe("not_live");
    // A source's clock ahead of ours, and a date that is simply wrong.
    expect(at("2026-12-30T10:20:00.000Z")).toBeUndefined();
    expect(at("2027-01-05T10:00:00.000Z")).toBe("not_live");
  });
});

describe("the radar's weeks", () => {
  it("ends the newest one two whole days before the scan's day", () => {
    for (const now of ["2026-12-30T00:00:00Z", "2026-12-30T23:59:59Z"]) {
      const end = weeksEnd(Date.parse(now));
      expect(weekDays(0, end)).toEqual({ from: "2026-12-21", to: "2026-12-27" });
      expect(weekDays(1, end)).toEqual({ from: "2026-12-14", to: "2026-12-20" });
    }
  });

  it("places a post by the UTC day it was collected", () => {
    const end = weeksEnd(Date.parse("2026-12-30T03:21:00Z"));
    const week = (iso: string) => weekOf(Date.parse(iso), end);
    expect(week("2026-12-27T23:59:59.999Z")).toBe(0);
    expect(week("2026-12-21T00:00:00.000Z")).toBe(0);
    expect(week("2026-12-20T23:59:59.999Z")).toBe(1);
    expect(week("2026-12-28T00:00:00.000Z")).toBeLessThan(0);
  });
});

describe("the scheduled job", () => {
  it("runs nightly at a minute no other job uses, clear of the briefing at 04:00, under its switch", () => {
    const task = SCHEDULED_TASKS.find((t) => t.name === "radar:scan")!;
    expect(task.switch).toBe("radar_scan");
    const [minute, hour] = task.cron.split(" ").map(Number);
    expect(task.cron).toBe(`${minute} ${hour} * * *`);
    expect(Math.abs(hour! * 60 + minute! - 4 * 60)).toBeGreaterThan(15);
    const minutes = (field: string): number[] =>
      field.startsWith("*/")
        ? Array.from({ length: 60 }, (_, i) => i).filter((i) => i % Number(field.slice(2)) === 0)
        : field.split(",").map(Number);
    for (const other of SCHEDULED_TASKS.filter((t) => t !== task))
      expect(minutes(other.cron.split(" ")[0]!), other.name).not.toContain(minute);
    expect(task.does).toMatch(/never changed or removed/);
  });
});

function archived(id: string): ArchivedPost {
  return {
    id,
    droneIds: [],
    filedOn: [],
    sourceId: "s",
    sourceName: "Outlet",
    status: "processed",
    collectedAt: "2026-12-30T10:00:00.000Z",
    publishedAt: "2026-12-30T09:00:00.000Z",
    ownSearch: false,
  };
}
