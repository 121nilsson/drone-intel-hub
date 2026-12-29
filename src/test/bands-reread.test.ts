import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { BANDS_READER } from "@/entities/normalization/frequency-text";
import type { DispatchRepository } from "@/shared/contracts/repository";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { rereadBands, resetBandsReread } from "@/shared/infra/ingest/bands-reread.server";
import { bandsReadBefore } from "@/shared/infra/ingest/requeue";

const post = (over: Partial<RawDispatch> = {}): RawDispatch => ({
  id: "p1",
  sourceId: "s",
  sourceName: "Source",
  externalId: "p1",
  url: "https://example.com/p1",
  text: "The Moth hears the 5 MHz-6 GHz spectrum.",
  createdAt: "2026-12-19T05:00:00Z",
  status: "processed",
  ...over,
});

/** An archive of which the queue holds nothing until a post is preloaded, as the sync's window. */
function archive(posts: RawDispatch[]) {
  const held: RawDispatch[] = [];
  const dispatches = {
    list: () => held,
    preload: async (ids: string[]) =>
      void held.push(...posts.filter((p) => ids.includes(p.id) && !held.includes(p))),
    update: (id: string, patch: Partial<RawDispatch>) =>
      void Object.assign(
        held.find((p) => p.id === id)!,
        patch,
      ),
  } as unknown as DispatchRepository;
  const postsMentioning = vi.fn(async (term: string) =>
    posts
      .filter((p) => p.text.toLowerCase().includes(term.toLowerCase()))
      .map((p) => ({ id: p.id, text: p.text }) as VerificationPostRow),
  );
  return { dispatches, verification: { postsMentioning }, postsMentioning };
}

beforeEach(resetBandsReread);

describe("posts whose frequencies an earlier reader misread", () => {
  it("are handed back from the whole archive, up to the limit, and once", async () => {
    const posts = [post(), post({ id: "p2", text: "Діапазон 200–8800 МГц." })];
    const { dispatches, verification, postsMentioning } = archive(posts);
    expect(await rereadBands(dispatches, verification, 1)).toBe(1);
    expect(await rereadBands(dispatches, verification, 25)).toBe(1);
    expect(posts.every((p) => p.status === "pending" && p.reanalyze)).toBe(true);
    // As processPending files them.
    for (const p of posts) Object.assign(p, { status: "processed", bandsReader: BANDS_READER });
    expect(await rereadBands(dispatches, verification, 25)).toBe(0);
    // Nothing is left, so the archive is not searched again while this process runs.
    const searches = postsMentioning.mock.calls.length;
    expect(await rereadBands(dispatches, verification, 25)).toBe(0);
    expect(postsMentioning.mock.calls.length).toBe(searches);
  });

  it("searches nothing when the run has no room for them", async () => {
    const { dispatches, verification, postsMentioning } = archive([post()]);
    expect(await rereadBands(dispatches, verification, 0)).toBe(0);
    expect(postsMentioning).not.toHaveBeenCalled();
    expect(await rereadBands(dispatches, verification, 5)).toBe(1);
  });

  it("are only those processed, with a text the reader reads otherwise now", () => {
    expect(bandsReadBefore(post())).toBe(true);
    expect(bandsReadBefore(post({ text: "a 2.4 GHz link" }))).toBe(false);
    expect(bandsReadBefore(post({ status: "irrelevant" }))).toBe(false);
    expect(bandsReadBefore(post({ status: "pending" }))).toBe(false);
    expect(bandsReadBefore(post({ bandsReader: BANDS_READER }))).toBe(false);
  });
});
