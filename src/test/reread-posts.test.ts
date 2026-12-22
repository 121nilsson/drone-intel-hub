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

it("reads the posts of the readings whose figures are gone, by id or by their URL, once a day", async () => {
  const entry = {
    id: "z",
    specs: [{ key: "range", label: "Range", claims: [{ value: 40, source: "x", sourceId: "p2" }] }],
  } as unknown as Drone;
  const drones = { list: () => [entry], get: () => entry, upsert: vi.fn() };
  const list = [
    reading("by-id", { dispatchId: "p1" }),
    reading("still-there", { dispatchId: "p2" }),
    reading("by-url", {}),
    reading("waiting", { dispatchId: "p3", status: "pending" }),
  ];
  const candidates = { list: () => list };
  const loadByIds = vi.fn(async (_c: string, ids: string[]) =>
    ids.map((id) => ({ doc: { id }, rev: 1 })),
  );
  const postsForVerification = vi.fn(async () => [{ id: "p9" }]);
  const read = (day: string) =>
    postsWithLostFigures(
      { drones, candidates },
      { loadByIds } as never,
      { postsForVerification } as never,
      day,
    );
  const posts = await read("2026-12-22");
  expect(postsForVerification).toHaveBeenCalledWith([], ["https://example.com/old"]);
  expect(posts.map((p) => p.id)).toEqual(["p1", "p9"]);
  // The same readings are not judged at every sync: once a day, or when the list changes.
  expect(await read("2026-12-22")).toEqual([]);
  expect(loadByIds).toHaveBeenCalledTimes(1);
  expect(await read("2026-12-23")).toHaveLength(2);
  list.push(reading("dropped-since", { dispatchId: "p4" }));
  expect((await read("2026-12-23")).map((p) => p.id)).toEqual(["p1", "p4", "p9"]);
});
