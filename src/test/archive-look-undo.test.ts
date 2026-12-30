import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { DocumentConflictError, type DocumentStore } from "@/shared/contracts/store";
import { restoreArchiveTexts } from "@/shared/infra/ingest/archive-look.server";

/** The undo of one look at the archive, from its Ledger row, against stored posts. */
const state = vi.hoisted(() => ({
  docs: new Map<string, { doc: unknown; rev: number }>(),
  conflicts: new Map<string, number>(),
  posts: [] as { id: string; why: string }[],
  events: [] as { action: string; after: { posts: string[]; left?: string[] } }[],
}));

const AT = "2026-12-31T00:00:00.000Z";
const RUN = `archive:${AT}`;

vi.mock("@/shared/infra/autonomy/ledger.server", () => ({
  recordAutonomyEvent: async (e: (typeof state.events)[number]) => void state.events.push(e),
}));
vi.mock("@/shared/infra/server-services.server", () => ({
  serverServices: () => ({
    ledger: { page: async () => ({ events: [{ after: { posts: state.posts } }] }) },
    backend: {
      documents: async () =>
        ({
          // The posts are older than the window the cache opens with.
          load: async () => [],
          loadByIds: async (_c: string, ids: string[]) =>
            ids.flatMap((id) => state.docs.get(id) ?? []),
          seed: async () => undefined,
          remove: async () => undefined,
          put: async (c: "dispatches", doc: RawDispatch, rev: number) => {
            const left = state.conflicts.get(doc.id) ?? 0;
            if (left > 0) {
              state.conflicts.set(doc.id, left - 1);
              throw new DocumentConflictError(c, doc.id);
            }
            state.docs.set(doc.id, { doc, rev: rev + 1 });
            return rev + 1;
          },
        }) as unknown as DocumentStore,
    },
  }),
}));

const stored = (id: string) => state.docs.get(id)!.doc as RawDispatch;

beforeEach(() => {
  state.docs.clear();
  state.conflicts.clear();
  state.events.length = 0;
  state.posts = ["a", "b"].map((id) => ({ id, why: "article" }));
  for (const id of ["a", "b"])
    state.docs.set(id, {
      rev: 1,
      doc: {
        id,
        sourceId: "s",
        sourceName: "Source",
        externalId: id,
        url: `https://example.com/${id}`,
        text: "The new text.",
        createdAt: "2026-10-01T00:00:00.000Z",
        status: "processed",
        archiveLook: { at: AT, found: "article", version: "v", before: "The old text." },
      } satisfies RawDispatch,
    });
});

describe("taking back a look at the archive", () => {
  it("gives the posts their text back, has them read again, and does it once", async () => {
    expect(await restoreArchiveTexts(RUN)).toMatchObject({ withdrawn: true });
    for (const id of ["a", "b"])
      expect(stored(id)).toMatchObject({
        text: "The old text.",
        status: "pending",
        reanalyze: true,
        archiveLook: { found: "restored" },
      });
    expect(state.events).toMatchObject([
      { action: "archive_texts_restored", after: { posts: ["a", "b"] } },
    ]);
    expect(await restoreArchiveTexts(RUN)).toMatchObject({ withdrawn: false });
    expect(state.events).toHaveLength(1);
  });

  it("records what it restored, and what it could not write", async () => {
    state.conflicts.set("b", 100);
    expect(await restoreArchiveTexts(RUN)).toMatchObject({ withdrawn: true });
    expect(stored("a").text).toBe("The old text.");
    expect(stored("b").text).toBe("The new text.");
    expect(state.events).toMatchObject([{ after: { posts: ["a"], left: ["b"] } }]);
  });
});
