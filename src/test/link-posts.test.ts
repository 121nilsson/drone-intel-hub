import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchLinkPosts } from "@/shared/infra/storage/store.functions";

const backend = vi.hoisted(() => ({ loadByIds: vi.fn(), serverStorage: true }));
vi.mock("@/shared/infra/storage/backend.server", () => ({
  createBackend: () => ({
    serverStorage: backend.serverStorage,
    documents: () => ({ loadByIds: backend.loadByIds }),
  }),
}));

// Run both sides of the server function without the HTTP transport.
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    handler: (fn: unknown) => fn,
    validator: (check: (value: unknown) => unknown) => ({
      handler:
        (fn: (value: unknown) => unknown) =>
        async ({ data }: { data: unknown }) =>
          fn({ data: check(data) }),
    }),
  }),
}));

describe("the posts behind a link", () => {
  beforeEach(() => {
    backend.serverStorage = true;
    backend.loadByIds.mockReset().mockResolvedValue([
      {
        doc: {
          id: "p1",
          sourceName: "Outlet",
          url: "https://example.org/1",
          text: "Kite flies",
          imageText: [{ text: "Range 40 km" }, { text: "Kite" }],
          extraction: { private: "not for this answer" },
        },
      },
    ]);
  });

  it("asks once for each and sends only what the panel shows", async () => {
    await expect(fetchLinkPosts({ data: { ids: ["p1", "p1", "p2"] } })).resolves.toEqual([
      {
        id: "p1",
        source: "Outlet",
        url: "https://example.org/1",
        text: "Kite flies",
        imageText: "Range 40 km\nKite",
      },
    ]);
    expect(backend.loadByIds).toHaveBeenCalledWith("dispatches", ["p1", "p2"]);
  });

  it("answers null where the server holds no archive", async () => {
    backend.serverStorage = false;
    await expect(fetchLinkPosts({ data: { ids: ["p1"] } })).resolves.toBeNull();
  });

  it.each([
    ["none", []],
    ["more than a page shows", Array.from({ length: 21 }, (_, i) => `p${i}`)],
    ["something that is no id", [{ $ne: "" }]],
    ["an empty one", [""]],
    ["one too long to be an id", ["x".repeat(501)]],
    ["no list", "p1"],
  ])("refuses %s before the storage is asked", async (_what, ids) => {
    await expect(fetchLinkPosts({ data: { ids: ids as string[] } })).rejects.toThrow("Invalid ids");
    expect(backend.loadByIds).not.toHaveBeenCalled();
  });
});
