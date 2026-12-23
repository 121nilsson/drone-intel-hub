import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { cardImages, filedPosts, makerChoices, systemLine } from "@/features/catalog/catalog-list";
import { fromSearchParams, toCatalogSearch } from "@/features/catalog/catalog-state";

const post = (id: string, day: number, droneIds: string[], width = 800): RawDispatch =>
  ({
    id,
    sourceName: "Outlet " + id,
    publishedAt: `2026-12-${String(day).padStart(2, "0")}T10:00:00.000Z`,
    createdAt: "2026-12-22T00:00:00.000Z",
    droneIds,
    media: [{ url: "", kind: "photo", asset: "img-" + id, width, height: width }],
  }) as unknown as RawDispatch;

describe("a system's picture on its card", () => {
  it("is the newest from a post that names only that system", () => {
    const images = cardImages([
      post("old", 1, ["a"]),
      post("new", 5, ["a"]),
      post("both", 9, ["a", "b"]),
    ]);
    expect(images.get("a")?.media.asset).toBe("img-new");
    expect(images.get("b")).toBeUndefined();
  });

  it("is never an icon-sized picture", () => {
    expect(cardImages([post("tiny", 1, ["a"], 20)]).size).toBe(0);
  });
});

describe("posts filed under a merged entry", () => {
  it("count for the entry the list shows, once", () => {
    const [p] = filedPosts([post("x", 1, ["a", "a-old"])], [{ id: "a", viewOf: ["a", "a-old"] }]);
    expect(p!.droneIds).toEqual(["a"]);
    expect(cardImages([p!]).has("a")).toBe(true);
  });
});

describe("makers to filter on", () => {
  it("joins spellings of one maker and names it as most entries do", () => {
    const { keys, label } = makerChoices([
      { manufacturer: "Saab" },
      { manufacturer: "Baykar" },
      { manufacturer: "BAYKAR" },
      { manufacturer: "Baykar" },
      {},
    ]);
    expect(keys.map((k) => label.get(k))).toEqual(["Baykar", "Saab"]);
  });
});

describe("the line under a system's name", () => {
  it("says so when the maker is not known", () => {
    expect(systemLine({ domain: "Air", scope: "unmanned" })).toBe(
      "Maker not known · Air · Unmanned",
    );
  });
});

describe("evidence and maker in the address", () => {
  it("survive a shared link, and an unknown level is dropped", () => {
    const url = { ev: "unconfirmed", maker: "saab" };
    expect(toCatalogSearch(fromSearchParams(url))).toEqual(url);
    expect(fromSearchParams({ ev: "maybe" }).evidence).toBeUndefined();
  });
});
