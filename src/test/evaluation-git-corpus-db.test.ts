import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/shared/infra/postgres/db.server";
import { createPostgresGitCorpusStore } from "@/shared/infra/postgres/evaluation-repo-corpus.server";

const configured = !!process.env["DATABASE_URL"];

/** Skipped without DATABASE_URL, like the other store-level tests: only the database can vouch. */
describe.skipIf(!configured)("the git corpus store", () => {
  const id = `test-git-corpus-${Date.now()}`;
  const store = createPostgresGitCorpusStore();
  const rows = () =>
    db()`select version, status, supersedes from eval_corpus where id = ${id} order by version`;

  afterAll(async () => {
    await db()`delete from eval_corpus where id = ${id}`;
  });

  it("stores a changed fixture as the next version, once", async () => {
    await store.insertGitFixture({ id, kind: "positive", fixture: { id, text: "a" } });
    const next = { id, version: 1, kind: "positive" as const, fixture: { id, text: "b" } };

    expect(await store.supersedeGitFixture(next)).toBe(true);
    expect(await store.supersedeGitFixture(next)).toBe(false);

    expect([...(await rows())]).toEqual([
      { version: 1, status: "superseded", supersedes: null },
      { version: 2, status: "approved", supersedes: 1 },
    ]);
    const latest = (await store.latestFixtures()).find((r) => r.id === id);
    expect(latest).toMatchObject({ version: 2, decidedBy: null, fixture: { id, text: "b" } });
  });

  it("supersedes a harvested version and stores the next as git_import", async () => {
    await db()`update eval_corpus set origin = 'agreement' where id = ${id} and version = 2`;
    const done = await store.supersedeGitFixture({
      id,
      version: 2,
      kind: "positive",
      fixture: { id, text: "c" },
    });

    expect(done).toBe(true);
    const latest = (await store.latestFixtures()).find((r) => r.id === id);
    expect(latest).toMatchObject({ version: 3, origin: "git_import" });
  });

  it("does not supersede a version an analyst decided", async () => {
    await db()`update eval_corpus set decided_by = 'analyst' where id = ${id} and version = 3`;

    const done = await store.supersedeGitFixture({
      id,
      version: 3,
      kind: "positive",
      fixture: { id, text: "d" },
    });

    expect(done).toBe(false);
    expect((await rows()).length).toBe(3);
  });
});
