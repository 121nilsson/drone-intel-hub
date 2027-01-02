import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { AutonomyEventInput } from "@/shared/infra/autonomy/ledger.server";
import { MAX_TRIES } from "@/shared/infra/ingest/archive-look.server";
import {
  lookAtDuplicates,
  PAGES_PER_RUN,
  resetDuplicateLook,
} from "@/shared/infra/ingest/duplicate-look.server";
import { LocalDispatchRepository } from "@/shared/infra/storage/local-repository";

const STORY =
  "The maker showed the Zephyr-9 to reporters on Thursday and said that it flies for eleven hours on one tank, which is twice what the version before it could do.";
const OTHER =
  "Two fishermen found a drone boat on the beach near Odesa this morning, and sappers closed the road until they had taken its warhead apart and carried it away.";

const post = (id: string, over: Partial<RawDispatch> = {}): RawDispatch => ({
  id,
  sourceId: "s",
  sourceName: "Source",
  externalId: id,
  url: `https://example.com/${id}`,
  text: "",
  createdAt: "2026-12-01T00:00:00Z",
  status: "duplicate",
  duplicateOf: "holder",
  ...over,
});

function setUp(pages: Record<string, string | null | undefined>) {
  const dispatches = new LocalDispatchRepository();
  dispatches.add(post("holder", { status: "processed", text: STORY, duplicateOf: undefined }));
  for (const id of Object.keys(pages)) dispatches.add(post(id));
  const events: AutonomyEventInput[] = [];
  const text = vi.fn(async (d: RawDispatch) => pages[d.id]);
  const duplicatesNeverLookedAt = vi.fn(async (limit: number) =>
    dispatches
      .list()
      .filter((d) => d.status === "duplicate" && !d.duplicateBy && !d.duplicateLook)
      .slice(0, limit)
      .map((d) => d.id),
  );
  const look = (limit = 25) =>
    lookAtDuplicates(
      {
        dispatches,
        verification: { duplicatesNeverLookedAt },
        text,
        record: async (e) => void events.push(e),
        now: "2027-01-02T00:00:00Z",
      },
      limit,
    );
  const get = (id: string) => dispatches.list().find((d) => d.id === id)!;
  return { look, get, events, text, dispatches, duplicatesNeverLookedAt };
}

beforeEach(resetDuplicateLook);
afterEach(() => vi.unstubAllEnvs());

describe("the second look at old duplicates", () => {
  it("hands another story to the queue and leaves a copy a copy", async () => {
    const { look, get, events } = setUp({ copy: `${STORY} via @x`, other: OTHER });
    expect(await look()).toBe(1);
    expect(get("other")).toMatchObject({
      status: "pending",
      text: OTHER,
      attempts: 0,
      duplicateLook: { found: "other_story", of: "holder" },
    });
    expect(get("other").duplicateOf).toBeUndefined();
    expect(get("copy")).toMatchObject({
      status: "duplicate",
      text: "",
      duplicateOf: "holder",
      duplicateLook: { found: "copy" },
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: "duplicates_reopened",
      before: { posts: [{ id: "other", duplicateOf: "holder" }] },
    });
  });

  it("leaves a copy of the same address a copy, though its page says more than the stored text", async () => {
    const { look, get, text, dispatches } = setUp({ tracked: `${STORY} ${OTHER}` });
    dispatches.update("tracked", { url: "https://example.com/holder?utm_source=rss" });
    expect(await look()).toBe(0);
    expect(text).not.toHaveBeenCalled();
    expect(get("tracked")).toMatchObject({
      status: "duplicate",
      duplicateBy: "url",
      duplicateLook: { found: "copy" },
    });
  });

  it("reads the article when the post with its address was dropped on a teaser", async () => {
    const { look, get, dispatches } = setUp({ full: OTHER });
    dispatches.update("holder", { status: "irrelevant", text: "" });
    dispatches.update("full", { url: "https://example.com/holder?utm_source=rss" });
    expect(await look()).toBe(1);
    expect(get("full")).toMatchObject({ status: "pending", text: OTHER });
  });

  it("looks once, and stops asking when none is left", async () => {
    const { look, text, duplicatesNeverLookedAt } = setUp({ copy: STORY });
    await look();
    await look();
    await look();
    expect(text).toHaveBeenCalledTimes(1);
    expect(duplicatesNeverLookedAt).toHaveBeenCalledTimes(2);
  });

  it("queues one of two copies of the same other story", async () => {
    const { look, get } = setUp({ a: OTHER, b: OTHER });
    expect(await look()).toBe(1);
    const [pending, duplicate] = ["a", "b"]
      .map(get)
      .sort((x, y) => y.status.localeCompare(x.status));
    expect([pending!.status, duplicate!.status]).toEqual(["pending", "duplicate"]);
    expect(duplicate!.duplicateOf).toBe(pending!.id);
  });

  it("tries a page that does not answer a few times, and lets one that is gone be", async () => {
    const { look, get, text } = setUp({ down: undefined, gone: null });
    await look();
    expect(get("down").duplicateLook).toBeUndefined();
    expect(get("gone").duplicateLook?.found).toBe("unreadable");
    for (let i = 0; i < MAX_TRIES + 1; i++) await look();
    expect(get("down").duplicateLook?.found).toBe("unreadable");
    expect(text.mock.calls.filter(([d]) => d.id === "down")).toHaveLength(MAX_TRIES);
  });

  it("asks for no more than a run may, and for nothing with the switch off", async () => {
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`p${i}`, null]));
    const { look, text } = setUp(many);
    await look(100);
    expect(text).toHaveBeenCalledTimes(PAGES_PER_RUN);
    vi.stubEnv("ARCHIVE_LOOK", "off");
    await look(100);
    expect(text).toHaveBeenCalledTimes(PAGES_PER_RUN);
  });
});
