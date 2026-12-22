import { afterEach, describe, expect, it } from "vitest";
import { MAX_POST_CHARS, type ReadScope } from "@/entities/incident/reading";
import type { IncidentReader } from "@/shared/contracts/incidents";
import { db } from "@/shared/infra/postgres/db.server";
import { createPostgresIncidentReadRepo } from "@/shared/infra/postgres/incident-read-repo.server";
import { createPostgresSyncStateRepo } from "@/shared/infra/postgres/sync-state-repo.server";

/** The adapter is SQL, so it needs a real database with the migrations applied. */
const configured = !!process.env["DATABASE_URL"];
const ID = "__incident_test_";
const AT = "2026-12-22T12:00:00.000Z";
const SINCE = "2026-12-21T00:00:00.000Z";
const v1: IncidentReader = { provider: "p", model: "m", promptVersion: `${ID}1` };
const v2 = { ...v1, promptVersion: `${ID}2` };
const items = [{ kind: "strike", weapon: "drone", place: "Odesa", quote: "hit" }] as const;

const suspect = { patterns: ["x"], at: AT };
async function dispatch(id: string, status: string, data: object = {}) {
  const sql = db();
  const doc = {
    id: ID + id,
    status,
    text: "Drones hit Odesa.",
    sourceName: "S",
    url: "u",
    ...data,
  };
  await sql`
    insert into dispatches (id, source_id, status, created_at, data)
    values (${ID + id}, ${ID}, ${status}, ${AT}, ${sql.json({ ...doc, createdAt: AT } as never)})`;
}

describe.skipIf(!configured)("incident reads in PostgreSQL", () => {
  const repo = createPostgresIncidentReadRepo();
  const opts = {
    scope: { statuses: ["processed"], namedToo: false } as ReadScope,
    maxAttempts: 2,
  };
  const ref = (id: string, run = "run:1") => ({ postId: ID + id, run });
  const own = (ids: string[]) =>
    ids
      .filter((id) => id.startsWith(ID))
      .map((id) => id.slice(ID.length))
      .sort();
  const unread = async (version: string, o = opts) =>
    own((await repo.unread(version, SINCE, o)).map((p) => p.id));
  const inForce = async () => own((await repo.inForce(10_000)).map((r) => r.reading.postId));
  const save = (id: string, reader = v1, found: readonly unknown[] = items, run = "run:1") =>
    repo.save({ ...reader, ...ref(id, run), readAt: AT, items: found as never });

  afterEach(async () => {
    const sql = db();
    await sql`delete from incident_reads where post_id like ${ID + "%"}`;
    await sql`delete from dispatches where id like ${ID + "%"}`;
    await sql`delete from incident_control_answers where prompt_version like ${ID + "%"}`;
    await sql`delete from sync_state where name = ${ID}`;
  });

  it("offers the posts in scope, and each only until this version has read it", async () => {
    await dispatch("a", "processed");
    await dispatch("named", "processed", { droneIds: ["x"] });
    await dispatch("irrelevant", "irrelevant");
    await dispatch("pending", "pending");
    await dispatch("flagged", "processed", { injectionSuspect: suspect });
    await dispatch("cleared", "processed", {
      injectionSuspect: suspect,
      injectionReview: { verdict: "cleared", at: AT },
    });
    expect(await unread(v1.promptVersion)).toEqual(["a", "cleared"]);
    const wide = { statuses: ["processed", "irrelevant"], namedToo: true } as const;
    expect(await unread(v1.promptVersion, { ...opts, scope: wide })).toEqual([
      "a",
      "cleared",
      "irrelevant",
      "named",
    ]);
    await save("a", v1, []);
    expect(await unread(v1.promptVersion)).toEqual(["cleared"]);
    expect(await unread(v2.promptVersion)).toEqual(["a", "cleared"]);
    expect(await repo.queued()).toBeGreaterThanOrEqual(1);
  });

  it("gives up on a post after the unreadable replies allowed, keeping an older answer", async () => {
    await dispatch("a", "processed");
    await save("a", v1);
    for (let i = 0; i < 2; i++) {
      expect(await unread(v2.promptVersion)).toEqual(["a"]);
      await repo.noteUnreadable(ID + "a", v2, AT);
    }
    expect(await unread(v2.promptVersion)).toEqual([]);
    expect(await inForce()).toEqual(["a"]);
  });

  it("tries a post an older version gave up on again, as often as the first time", async () => {
    await dispatch("a", "processed");
    for (const version of [v1, v2])
      for (let i = 0; i < 2; i++) {
        expect(await unread(version.promptVersion)).toEqual(["a"]);
        await repo.noteUnreadable(ID + "a", version, AT);
      }
    expect(await unread(v2.promptVersion)).toEqual([]);
  });

  it("withdraws and restores a run's own readings, never a later run's", async () => {
    await dispatch("a", "processed");
    expect(await save("a")).toEqual([]);
    await repo.withdraw([ref("a")], "test", AT);
    await repo.restore([ref("a")], AT);
    expect(await save("a", v2, items, "run:2")).toEqual(items);
    const [row] = (await repo.inForce(10_000)).filter((r) => r.reading.postId === ID + "a");
    expect(row!.reading.run).toBe("run:2");
    expect(row!.reading).not.toHaveProperty("putBackAt");
    expect(await repo.withdraw([ref("a")], "test", AT)).toEqual([]);
    expect(await inForce()).toEqual(["a"]);
    expect(await repo.withdraw([ref("a", "run:2")], "test", AT)).toEqual([ref("a", "run:2")]);
    expect(await repo.restore([ref("a")], AT)).toEqual([]);
    expect(await inForce()).toEqual([]);
  });

  it("shows a reading while its post stands and it is not withdrawn", async () => {
    await dispatch("a", "processed");
    await dispatch("none", "processed");
    await dispatch("flagged", "processed", { injectionSuspect: suspect });
    await save("a");
    await save("none", v1, []);
    await save("flagged");
    await save("gone");
    expect(await inForce()).toEqual(["a", "none"]);
    const [row] = (await repo.inForce(10_000)).filter((r) => r.reading.postId === ID + "a");
    expect(row!.reading.items).toEqual(items);
    expect(row!.post).toEqual({ id: ID + "a", sourceName: "S", url: "u", createdAt: AT });

    expect(await repo.withdraw([ref("a")], "test", AT)).toEqual([ref("a")]);
    expect(await repo.withdraw([ref("a")], "test", AT)).toEqual([]);
    expect(await inForce()).toEqual(["none"]);
    // Withdrawn is final: neither a later version nor a late write brings it back.
    expect(await unread(v2.promptVersion)).toEqual(["none"]);
    await save("a", v2);
    expect(await inForce()).toEqual(["none"]);
    expect(await repo.restore([ref("a")], AT)).toEqual([ref("a")]);
    const [back] = (await repo.inForce(10_000)).filter((r) => r.reading.postId === ID + "a");
    expect(back!.reading.putBackAt).toBe(AT);
  });

  it("says when a post was longer than the reader is shown", async () => {
    await dispatch("a", "processed", { text: "x".repeat(MAX_POST_CHARS + 1) });
    await save("a", v1, []);
    const [row] = (await repo.inForce(10_000)).filter((r) => r.reading.postId === ID + "a");
    expect(row!.cut).toBe(true);
  });

  it("counts a post in the queue only until the pipeline has read it once", async () => {
    const before = await repo.queued();
    await dispatch("new", "pending");
    await dispatch("again", "pending", { analysis: { promptVersion: "drone-osint-v9/1" } });
    expect(await repo.queued()).toBe(before + 1);
  });

  it("finds the posts that may hold the air force's count of a night", async () => {
    const text = "Ukraine's Air Force: overnight Russia launched 120 drones.";
    await dispatch("raid", "irrelevant", { text });
    await dispatch("other", "processed");
    await dispatch("flagged", "processed", { text, injectionSuspect: suspect });
    expect(own((await repo.raidPosts(SINCE)).map((p) => p.id))).toEqual(["raid"]);
  });

  it("gives the text of a post only when nobody was asked what happened in it", async () => {
    const by = (v: string) => ({ analysis: { promptVersion: v }, text: `${ID} ${v}` });
    await dispatch("old", "processed", by("drone-osint-v8/2"));
    await dispatch("new", "processed", by("drone-osint-v12/1"));
    await dispatch("read", "processed", by("drone-osint-v8/3"));
    await save("read", v1, []);
    const texts = (await repo.coverage(SINCE, 9)).flatMap((p) => p.unaskedText ?? []);
    expect(texts.filter((t) => t.startsWith(ID))).toEqual([`${ID} drone-osint-v8/2`]);
  });

  it("keeps the newest answer to a control per reader, and a stored switch", async () => {
    await repo.saveControlAnswer(v1, { controlId: "c", right: false, askedAt: SINCE }, []);
    await repo.saveControlAnswer(v1, { controlId: "c", right: true, askedAt: AT }, items);
    expect(await repo.controlAnswers(v1)).toEqual([{ controlId: "c", right: true, askedAt: AT }]);
    expect(await repo.controlAnswers(v2)).toEqual([]);
    const slots = createPostgresSyncStateRepo();
    await slots.writeSlot(ID, { on: false });
    expect(await slots.writeSlot(ID, { on: true })).toBe(true);
    expect((await slots.readSlots([ID]))![0]!.lastResult).toEqual({ on: true });
  });
});
