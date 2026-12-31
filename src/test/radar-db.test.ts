import { afterEach, describe, expect, it } from "vitest";
import { recordOf } from "@/entities/radar/record";
import { db } from "@/shared/infra/postgres/db.server";
import { createPostgresRadarRepo } from "@/shared/infra/postgres/radar-repo.server";

/** The adapter is SQL, so it needs a real database with the migrations applied. */
const configured = !!process.env["DATABASE_URL"];
const ID = "__radar_test_";
const AT = "2026-12-30T10:00:00.000Z";
const NIGHT = "2026-12-31T03:21:00.000Z";
const NEXT = "2027-01-01T03:21:00.000Z";
/** No scan runs on this day, so the test cannot replace a real night's result. */
const TEST_NIGHT = "1999-12-31";

async function dispatch(id: string, status: string, data: object = {}) {
  const sql = db();
  const doc = { id: ID + id, status, sourceName: "Outlet", text: "t", createdAt: AT, ...data };
  await sql`
    insert into dispatches (id, source_id, status, created_at, processed_at, data)
    values (${ID + id}, ${ID}, ${status}, ${AT}, ${AT}, ${sql.json(doc as never)})`;
}
async function candidate(id: string, status: string, data: object) {
  const sql = db();
  await sql`
    insert into candidates (id, status, tier, created_at, data)
    values (${ID + id}, ${status}, 1, ${AT}, ${sql.json({ id: ID + id, status, ...data } as never)})`;
}

describe.skipIf(!configured)("the radar's recording in PostgreSQL", () => {
  const repo = createPostgresRadarRepo();
  const mine = async () => (await repo.unrecorded(ID, 50)).filter((p) => p.id.startsWith(ID));
  const recordMine = async () =>
    repo.record((await mine()).flatMap((p) => recordOf(p, { now: NIGHT, began: NIGHT }) ?? []));
  const recorded = async () => {
    const r = await repo.recorded(AT);
    return {
      posts: r.posts.filter((p) => p.postId.startsWith(ID)),
      mentions: r.mentions.filter((m) => m.postId.startsWith(ID)),
    };
  };

  afterEach(async () => {
    const sql = db();
    await sql`delete from radar_mentions where post_id like ${ID + "%"}`;
    await sql`delete from radar_posts where post_id like ${ID + "%"}`;
    await sql`delete from radar_nights where night = ${TEST_NIGHT}::date`;
    await sql`delete from candidates where id like ${ID + "%"}`;
    await sql`delete from dispatches where id like ${ID + "%"}`;
    await sql`delete from sources where id = ${ID}`;
  });

  it("reads judged posts with their source and every entry they are tied to", async () => {
    const sql = db();
    await sql`
      insert into sources (id, platform, handle, data)
      values (${ID}, 'Telegram', '@x', ${sql.json({ kind: "media", alignment: "UA" })})`;
    await dispatch("a", "processed", {
      publishedAt: AT,
      provenance: { sourceTimestamp: { semantics: "source_published" } },
      gateVersion: "gate/1",
      outcome: "queued",
      droneIds: ["x"],
      candidateIds: [`${ID}old`, `${ID}gone`],
    });
    await candidate("old", "merged", { resolvedInto: "y" });
    await candidate("own", "promoted", { resolvedInto: "z", dispatchId: `${ID}a` });
    await candidate("waits", "pending", { resolvedInto: "w", dispatchId: `${ID}a` });
    await dispatch("b", "pending");
    await dispatch("c", "duplicate", { duplicateOf: `${ID}a` });
    const [a, c, ...rest] = await mine();
    expect(rest).toEqual([]);
    expect({ ...a, filedOn: [...a!.filedOn].sort() }).toEqual({
      id: `${ID}a`,
      outcome: "queued",
      droneIds: ["x"],
      filedOn: ["y", "z"],
      sourceId: ID,
      sourceName: "Outlet",
      status: "processed",
      collectedAt: AT,
      judgedAt: AT,
      publishedAt: AT,
      semantics: "source_published",
      gateVersion: "gate/1",
      ownSearch: false,
      platform: "Telegram",
      kind: "media",
      alignment: "UA",
    });
    expect(c).toMatchObject({ status: "duplicate", duplicateOf: `${ID}a`, filedOn: [] });
    expect((await repo.waiting()).pending).toBeGreaterThanOrEqual(1);
  });

  it("writes a post with its mentions once and gives back what was written", async () => {
    await dispatch("a", "processed", { publishedAt: AT, outcome: "auto-merged", droneIds: ["x"] });
    const [archived] = await mine();
    const record = recordOf(archived!, { now: NIGHT, began: NIGHT })!;
    expect(await repo.record([record])).toEqual({ posts: 1, mentions: 1, backfilled: 1 });
    expect(await mine()).toEqual([]);
    const changed = {
      post: { ...record.post, outlet: "other" },
      mentions: [{ ...record.mentions[0]!, subject: "y" }],
    };
    expect(await repo.record([changed])).toEqual({ posts: 0, mentions: 0, backfilled: 0 });
    expect(await recorded()).toEqual({ posts: [record.post], mentions: record.mentions });
    expect((await repo.recordingBegan())! <= NIGHT).toBe(true);
  });

  it("takes a post whose feed wrote a year that no calendar has", async () => {
    await dispatch("typo", "processed", { publishedAt: "Tue, 22 Dec 20226 08:26:27 +0000" });
    await dispatch("good", "processed", { publishedAt: AT });
    expect(await recordMine()).toMatchObject({ posts: 2 });
    const { posts } = await recorded();
    expect(posts.map((p) => [p.postId.slice(ID.length), p.dateBasis]).sort()).toEqual([
      ["good", "unstamped"],
      ["typo", "none"],
    ]);
  });

  it("knows a page that was dated after it was stored from one read with its date", async () => {
    await dispatch("later", "processed", {
      publishedAt: AT,
      pageDate: { at: NIGHT, found: "date" },
    });
    await dispatch("read", "processed", { publishedAt: AT });
    expect((await mine()).map((p) => p.datedLater)).toEqual([true, undefined]);
    await recordMine();
    expect((await recorded()).posts.map((p) => [p.dateBasis, p.publishedAt])).toEqual([
      ["none", undefined],
      ["unstamped", AT],
    ]);
  });

  it("finds a system the queue tied to a recorded post, until it has its mention", async () => {
    await dispatch("a", "processed", { outcome: "queued", droneIds: ["x"] });
    await recordMine();
    const tied = async (before: string) =>
      (await repo.tiedSince(before)).filter((p) => p.id.startsWith(ID));
    expect(await tied(NEXT)).toEqual([]);
    await candidate("c", "promoted", { resolvedInto: "new", dispatchId: `${ID}a` });
    expect(await tied(NIGHT)).toEqual([]);
    expect(await tied(NEXT)).toEqual([
      {
        id: `${ID}a`,
        outcome: "queued",
        droneIds: ["x"],
        filedOn: ["new"],
        mentioned: ["x"],
        matchedOnly: ["x"],
      },
    ]);
    const late = { postId: `${ID}a`, subject: "new", filed: true, late: true, writtenAt: NEXT };
    expect(await repo.addMentions([late])).toBe(1);
    expect(await repo.addMentions([{ ...late, late: false }])).toBe(0);
    expect(await tied(NEXT)).toEqual([]);
    expect((await recorded()).mentions).toContainEqual(late);
  });

  it("finds a filing on an entry the post was only matched to, and keeps both rows", async () => {
    await dispatch("a", "processed", { outcome: "queued", droneIds: ["x"] });
    await recordMine();
    await candidate("c", "merged", { resolvedInto: "x", dispatchId: `${ID}a` });
    const tied = async () => (await repo.tiedSince(NEXT)).filter((p) => p.id.startsWith(ID));
    expect(await tied()).toMatchObject([{ filedOn: ["x"], matchedOnly: ["x"] }]);
    const filing = { postId: `${ID}a`, subject: "x", filed: true, late: true, writtenAt: NEXT };
    expect(await repo.addMentions([filing])).toBe(1);
    expect(await tied()).toEqual([]);
    expect((await recorded()).mentions.map((m) => m.filed).sort()).toEqual([false, true]);
  });

  it("reads what the archive says of a recorded post, and the names that wait", async () => {
    await dispatch("a", "processed", {
      contentHash: "h",
      pipelineVersion: "v10",
      degradedRead: { at: AT, notes: [], rereads: 0 },
    });
    await dispatch("dropped", "irrelevant");
    await recordMine();
    const read = { dispatchId: `${ID}a`, origins: ["other"], photos: ["p"] };
    await candidate("waits", "pending", { ...read, extraction: { name: " Chorna " } });
    await candidate("aged", "discarded", {
      dispatchId: `${ID}a`,
      agedOut: { reason: "uncorroborated" },
      extraction: { name: "Aged" },
    });
    await candidate("refused", "discarded", {
      dispatchId: `${ID}a`,
      extraction: { name: "Refused" },
    });
    const facts = await repo.facts(AT);
    expect(facts.get(`${ID}a`)).toEqual({
      contentHash: "h",
      origins: ["other"],
      photos: ["p"],
      reader: "v10",
      degraded: true,
    });
    expect(facts.has(`${ID}dropped`)).toBe(false);
    const names = (await repo.queuedNames()).filter((q) => q.postId.startsWith(ID));
    expect(names.map((q) => q.name).sort()).toEqual(["Aged", "Chorna"]);
  });

  it("reads what every filed reading says of users, without the rest of the reading", async () => {
    const part = { name: "Two", aliases: ["2"], operators: ["PL"], specs: [{ key: "range" }] };
    const extraction = {
      name: "One",
      operators: ["UA"],
      metadata: { engine: "ai", tokens: 9 },
      systemExtractions: [part, { name: "Three" }],
      summary: "long",
    };
    const filed = { dispatchId: `${ID}p`, resolvedInto: "x" };
    await candidate("filed", "merged", { ...filed, extraction });
    await candidate("none", "merged", { ...filed, extraction: { name: "None", operators: [] } });
    await candidate("queued", "pending", { ...filed, extraction });
    const mine = (await repo.operatorReadings()).filter((r) => r.postId.startsWith(ID));
    expect(mine).toEqual([
      {
        postId: `${ID}p`,
        subject: "x",
        reading: {
          name: "One",
          operators: ["UA"],
          metadata: { engine: "ai" },
          systemExtractions: [
            { name: "Two", aliases: ["2"], operators: ["PL"] },
            { name: "Three", aliases: [] },
          ],
        },
      },
    ]);
  });

  it("gives the figures earlier nights listed, and nothing of a night that had no such list", async () => {
    const rows = [{ key: "x|range", day: "1999-12-30", claims: ["c"], held: false }];
    const shown = (since: string, before: string) => repo.shownFigures(since, before);
    await repo.saveNight({ night: TEST_NIGHT, computedAt: AT, result: { figures: { rows } } });
    expect(await shown("1999-12-01", "2000-01-01")).toEqual([{ night: TEST_NIGHT, rows }]);
    expect(await shown("1999-12-01", TEST_NIGHT)).toEqual([]);
    await repo.saveNight({ night: TEST_NIGHT, computedAt: AT, result: { version: 1 } });
    expect(await shown("1999-12-01", "2000-01-01")).toEqual([]);
  });

  it("keeps one result per night, the latest", async () => {
    await repo.saveNight({ night: TEST_NIGHT, computedAt: AT, result: { n: 1 } });
    await repo.saveNight({ night: TEST_NIGHT, computedAt: NIGHT, result: { n: 2 } });
    expect((await repo.nights(10_000)).filter((n) => n.night === TEST_NIGHT)).toEqual([
      { night: TEST_NIGHT, computedAt: NIGHT, result: { n: 2 } },
    ]);
  });
});
