// @vitest-environment jsdom
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import type { Drone } from "@/entities/drone/types";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { Ctx, type Services } from "@/shared/infra/services-context";
import { useDrones } from "@/shared/infra/use-services";
import { browserDroneLock } from "./fixtures/browser-drone-lock";

const makeDrone = (id: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "??",
  operators: [],
  propulsion: "Unknown",
  summary: "Sample",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

const donor = (id: string, into: string, over: Partial<Drone> = {}) =>
  makeDrone(id, {
    mergedInto: into,
    mergedAt: "2026-02-01T00:00:00.000Z",
    mergedBy: "analyst",
    ...over,
  });

async function repoWith(seed: Drone[]) {
  localStorage.clear();
  const store = new LocalStorageStore(browserDroneLock());
  await store.seed("drones", seed);
  const drones = new LocalDroneRepository();
  await drones.attach(store);
  await drones.flush();
  return drones;
}

beforeEach(() => localStorage.clear());

describe("the catalogue a page reads", () => {
  it("shows a merge group as one entry while list and get stay on the stored documents", async () => {
    const repo = await repoWith([
      makeDrone("k", { name: "Geran-2" }),
      donor("d", "k", { name: "Shahed-136" }),
    ]);
    expect(repo.list().map((x) => x.id)).toEqual(["k", "d"]);
    expect(repo.get("d")?.mergedInto).toBe("k");
    expect(repo.catalogue().map((x) => x.id)).toEqual(["k"]);
    expect(repo.catalogueGet("k")?.aliases).toContain("Shahed-136");
    expect(repo.catalogueGet("d")).toBeUndefined();
  });

  it("searches the group under the donor's name and never lists the donor", async () => {
    const repo = await repoWith([
      makeDrone("k", { name: "Geran-2" }),
      donor("d", "k", { name: "Shahed-136" }),
    ]);
    expect(repo.search("shahed").map((x) => x.id)).toEqual(["k"]);
  });

  it("server-renders the same catalogue as the client: the seed snapshot hides a donor too", () => {
    const seed = [makeDrone("k", { name: "Geran-2" }), donor("d", "k", { name: "Shahed-136" })];
    const live = new LocalDroneRepository();
    function Names() {
      return createElement(
        "p",
        null,
        useDrones()
          .map((x) => x.id)
          .join(","),
      );
    }
    const services = { drones: live, seed: { drones: seed } } as unknown as Services;
    const html = renderToString(
      createElement(Ctx.Provider, { value: services }, createElement(Names)),
    );
    expect(html).toContain(">k<");
  });
});

describe("a merge group's view is never stored", () => {
  async function viewOf() {
    const repo = await repoWith([makeDrone("k"), donor("d", "k")]);
    return { repo, view: repo.catalogue()[0]! };
  }

  it("refuses an upsert of the view, and of a copy made by spreading it", async () => {
    const { repo, view } = await viewOf();
    expect(() => repo.upsert(view)).toThrow(/read-only view/);
    expect(() => repo.upsert({ ...view, summary: "edited" })).toThrow(/read-only view/);
    expect(repo.get("k")?.viewOf).toBeUndefined();
  });

  it("refuses a confirmed edit or create that returns the view", async () => {
    const { repo, view } = await viewOf();
    await expect(repo.confirmed.edit("k", () => view)).rejects.toThrow(/read-only view/);
    expect(() => repo.confirmed.create({ ...view, id: "new" })).toThrow(/read-only view/);
  });

  it("keeps the stored documents free of the mark after an ordinary write", async () => {
    const { repo } = await viewOf();
    const stored = repo.get("k")!;
    repo.upsert({ ...stored, summary: "edited" });
    await repo.flush();
    expect(JSON.stringify(repo.list())).not.toContain("viewOf");
  });
});
