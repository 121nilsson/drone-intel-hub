import { expect, it, vi } from "vitest";
import type { Candidate, Drone } from "@/entities/drone/types";
import { postsWithLostFigures } from "@/shared/infra/ingest/reread-posts.server";

const reading = (id: string, over: Partial<Candidate>) =>
  ({
    id,
    status: "promoted",
    resolvedInto: "z",
    source: "Feed · https://example.com/old",
    extraction: { specs: [{ key: "range", label: "Range", value: 40, normalized: {} }] },
    ...over,
  }) as unknown as Candidate;

it("reads the posts of the readings whose figures are gone, by id or by their URL", async () => {
  const entry = {
    id: "z",
    specs: [{ key: "range", label: "Range", claims: [{ value: 40, source: "x", sourceId: "p2" }] }],
  } as unknown as Drone;
  const drones = { list: () => [entry], get: () => entry, upsert: vi.fn() };
  const candidates = {
    list: () => [
      reading("by-id", { dispatchId: "p1" }),
      reading("still-there", { dispatchId: "p2" }),
      reading("by-url", {}),
      reading("waiting", { dispatchId: "p3", status: "pending" }),
    ],
  };
  const loadByIds = vi.fn(async (_c: string, ids: string[]) =>
    ids.map((id) => ({ doc: { id }, rev: 1 })),
  );
  const postsForVerification = vi.fn(async () => [{ id: "p9" }]);
  const posts = await postsWithLostFigures(
    { drones, candidates },
    { loadByIds } as never,
    { postsForVerification } as never,
  );
  expect(postsForVerification).toHaveBeenCalledWith([], ["https://example.com/old"]);
  expect(posts.map((p) => p.id)).toEqual(["p1", "p9"]);
});
