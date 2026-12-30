import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { dateStoredPages } from "@/shared/infra/ingest/page-dates.server";

/** The loop's own fetch: which address it asks, and what each kind of answer means. */
const get = vi.hoisted(() => vi.fn());
vi.mock("@/shared/infra/sources/safe-fetch.server", () => ({ safeGet: get }));

const ID = "outlet|web:https://example.com/a?x=1&amp;y=2";
const LINE = "The drone flew over the range for an hour and came back to its crew, number";
const TEXT = Array.from({ length: 8 }, (_, i) => `${LINE} ${i}.`).join("\n\n");
const HTML = `<html><head><title>A</title><meta property="article:published_time" content="2026-11-02"></head><body><article><h1>A</h1>${TEXT.split(
  "\n\n",
)
  .map((p) => `<p>${p}</p>`)
  .join("")}</article></body></html>`;

let post: RawDispatch;
const run = () =>
  dateStoredPages({
    dispatches: {
      list: () => [post],
      preload: async () => {},
      flush: async () => {},
      update: (_id, patch) => void (post = { ...post, ...patch }),
    },
    drones: {
      list: () =>
        [{ id: "d", specs: [{ key: "r", claims: [{ sourceId: ID, value: "1" }] }] }] as never,
      upsert: () => {},
      flush: async () => {},
    },
    sources: [{ id: "outlet" }],
    verification: {
      pageDates: async () => [
        { id: ID, publishedAt: post.publishedAt ?? null, asked: !!post.pageDate },
      ],
    },
    record: async () => {},
  });

beforeEach(() => {
  get.mockReset();
  post = {
    id: ID,
    sourceId: "outlet",
    sourceName: "Outlet",
    externalId: "x",
    url: "https://example.com/a?x=1&amp;y=2",
    text: TEXT,
    createdAt: "2026-12-29T10:00:00.000Z",
    status: "processed",
  };
});

describe("asking a stored page for its date", () => {
  it("asks the address without its escaped ampersands and reads the page", async () => {
    get.mockResolvedValue({ ok: true, html: HTML, url: "https://example.com/a?x=1&y=2" });
    expect(await run()).toBe(1);
    expect(get).toHaveBeenCalledWith("https://example.com/a?x=1&y=2");
    expect(post.publishedAt).toBe("2026-11-02");
  });

  it("asks again when the page was not reached, and not when it is no article", async () => {
    for (const reason of ["fetch_failed", "private_host"]) {
      post.pageDateTries = undefined as never;
      get.mockResolvedValue({ ok: false, reason });
      await run();
      expect(post, reason).toMatchObject({ pageDateTries: 1 });
      expect(post.pageDate).toBeUndefined();
    }
    get.mockResolvedValue({ ok: false, reason: "not_html" });
    await run();
    expect(post.pageDate).toMatchObject({ found: "none" });
  });
});
