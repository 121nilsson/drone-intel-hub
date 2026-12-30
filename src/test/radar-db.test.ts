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
    expect(await repo.record([record])).toEqual({ posts: 1, mentions: 1 });
    expect(await mine()).toEqual([]);
    const changed = {
      post: { ...record.post, outlet: "other" },
      mentions: [{ ...record.mentions[0]!, subject: "y" }],
    };
    expect(await repo.record([changed])).toEqual({ posts: 0, mentions: 0 });
    expect(await recorded()).toEqual({ posts: [record.post], mentions: record.mentions });
    expect((await repo.recordingBegan())! <= NIGHT).toBe(true);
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
      { id: `${ID}a`, outcome: "queued", droneIds: ["x"], filedOn: ["new"], mentioned: ["x"] },
    ]);
    const late = { postId: `${ID}a`, subject: "new", filed: true, late: true, writtenAt: NEXT };
    expect(await repo.addMentions([late])).toBe(1);
    expect(await repo.addMentions([{ ...late, late: false }])).toBe(0);
    expect(await tied(NEXT)).toEqual([]);
    expect((await recorded()).mentions).toContainEqual(late);
  });

  it("keeps one result per night, the latest", async () => {
    await repo.saveNight({ night: TEST_NIGHT, computedAt: AT, result: { n: 1 } });
    await repo.saveNight({ night: TEST_NIGHT, computedAt: NIGHT, result: { n: 2 } });
    expect((await repo.nights(10_000)).filter((n) => n.night === TEST_NIGHT)).toEqual([
      { night: TEST_NIGHT, computedAt: NIGHT, result: { n: 2 } },
    ]);
  });
});
