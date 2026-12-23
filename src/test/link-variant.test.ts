import { describe, expect, it } from "vitest";
import { linkVariant } from "@/entities/drone/merge-intelligence";
import type { Drone } from "@/entities/drone/types";

const make = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "??",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

const rejected = {
  id: "r1",
  kind: "variant_of" as const,
  targetSystemId: "parent",
  status: "rejected" as const,
  date: "2026-01-01",
};

describe("linkVariant", () => {
  it("links a child under a parent", () => {
    const [parent, child] = linkVariant(make("parent"), make("child"));
    expect(parent.variantIds).toEqual(["child"]);
    expect(child.variantOfId).toBe("parent");
  });

  it("writes nothing when the relation was declined", () => {
    const pair: [Drone, Drone] = [make("parent"), make("child", { relations: [rejected] })];
    const [parent, child] = linkVariant(...pair);
    expect(parent).toBe(pair[0]);
    expect(child).toBe(pair[1]);
  });

  it("does not write back a link the system returned to candidate, until that is taken back", () => {
    const demotedAuto = { at: "2026-12-23T00:00:00Z", reason: "numbered models of one series" };
    const claim = { ...rejected, status: "candidate" as const, demotedAuto };
    const child = make("child", { relations: [claim] });
    expect(linkVariant(make("parent"), child)[1]).toBe(child);
    const back = { ...claim, demotedAuto: { ...demotedAuto, revokedAt: "2026-12-24T00:00:00Z" } };
    const free = make("child", { relations: [back] });
    expect(linkVariant(make("parent"), free)[1].variantOfId).toBe("parent");
  });

  it("does not overwrite a different parent", () => {
    const pair: [Drone, Drone] = [make("parent"), make("child", { variantOfId: "other" })];
    const [parent, child] = linkVariant(...pair);
    expect(parent).toBe(pair[0]);
    expect(child.variantOfId).toBe("other");
  });

  it("refuses a loop, including one only the catalogue shows", () => {
    // child is the parent's parent: linking child under parent would close a loop.
    const parent = make("parent", { variantOfId: "child" });
    const child = make("child");
    expect(linkVariant(parent, child)[1]).toBe(child);
    const mid = make("mid", { variantOfId: "child" });
    const top = make("parent", { variantOfId: "mid" });
    expect(linkVariant(top, child, [top, mid, child])[1]).toBe(child);
  });

  it("is idempotent for a link that already exists", () => {
    const [parent, child] = linkVariant(make("parent"), make("child"));
    const [again, childAgain] = linkVariant(parent, child);
    expect(again.variantIds).toEqual(["child"]);
    expect(childAgain.variantOfId).toBe("parent");
  });
});
