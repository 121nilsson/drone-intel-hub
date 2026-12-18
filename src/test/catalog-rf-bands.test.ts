// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { rfBandKey, rfBandKind } from "@/entities/normalization/rf-band";
import { bandChoices } from "@/features/catalog/band-choices";
import { rfBandLabel } from "@/shared/ui/format";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { browserDroneLock } from "./fixtures/browser-drone-lock";
import type { Drone } from "@/entities/drone/types";

describe("RF band label", () => {
  it("reads a stored band the way a person writes it", () => {
    expect(rfBandLabel("2.4_GHz")).toBe("2.4 GHz");
    expect(rfBandLabel("200_MHz_to_6_GHz")).toBe("200 MHz to 6 GHz");
    expect(rfBandLabel("5 MHZ")).toBe("5 MHz");
    expect(rfBandLabel("900-2200 MHz")).toBe("900-2200 MHz");
    expect(rfBandLabel("X-band")).toBe("X-band");
  });
});

describe("RF band folding", () => {
  it("folds spellings that differ only in case or separators", () => {
    expect(rfBandKey("2.4_GHz")).toBe(rfBandKey("2.4 GHz"));
    expect(rfBandKey("C band")).toBe(rfBandKey("C-band"));
    expect(rfBandKey("5 MHZ")).toBe(rfBandKey("5 MHz"));
  });
  it("keeps 2.4 GHz and 24 GHz apart", () => {
    expect(rfBandKey("2.4 GHz")).not.toBe(rfBandKey("24 GHz"));
  });
});

describe("what is not a band", () => {
  it("sets an antenna, a network and a tether apart from bands", () => {
    expect(rfBandKind("CRPA")).toBe("antenna");
    expect(rfBandKind("3G")).toBe("network");
    expect(rfBandKind("LTE")).toBe("network");
    expect(rfBandKind("LTE/3G")).toBe("network");
    expect(rfBandKind("Starlink")).toBe("network");
    expect(rfBandKind("Fiber (no RF)")).toBe("fiber");
    expect(rfBandKind("2.4 GHz")).toBe("band");
    expect(rfBandKind("X-band")).toBe("band");
    expect(rfBandKind("L1")).toBe("band");
    expect(rfBandKind("Jammer 2.4 GHz")).toBe("band");
  });

  it("builds one choice per folded band, most frequent first, with the others apart", () => {
    const c = bandChoices([
      "2.4_GHz",
      "2.4 GHz",
      "2.4 GHz",
      "5.8_GHz",
      "CRPA",
      "CRPA",
      "LTE",
      "C band",
      "C-band",
      "C-band",
    ]);
    expect(c.bands).toEqual(["2.4 GHz", "C-band", "5.8 GHz"]);
    expect(c.notBands).toEqual(["CRPA", "LTE"]);
  });
});

const drone = (id: string, band: string): Drone => ({
  id,
  name: id,
  aliases: [],
  domain: "Air",
  origin: "US",
  operators: [],
  propulsion: "",
  summary: "",
  specs: [],
  rf: [{ role: "uplink", band }],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

async function repoWith(seed: Drone[]) {
  localStorage.clear();
  const store = new LocalStorageStore(browserDroneLock());
  await store.seed("drones", seed);
  const repo = new LocalDroneRepository();
  await repo.attach(store);
  await repo.flush();
  return repo;
}

beforeEach(() => localStorage.clear());

describe("the band filter", () => {
  it("finds an entry under any spelling of the chosen band, old links included", async () => {
    const repo = await repoWith([
      drone("a", "2.4_GHz"),
      drone("b", "2.4 GHz"),
      drone("c", "5.8 GHz"),
    ]);
    const ids = (bands: string[]) =>
      repo
        .search("", { bands })
        .map((d) => d.id)
        .sort();
    expect(ids(["2.4 GHz"])).toEqual(["a", "b"]);
    expect(ids(["2.4_GHz"])).toEqual(["a", "b"]);
  });

  it('finds the entries whose propulsion maps onto no family under "none"', async () => {
    const repo = await repoWith([
      { ...drone("jet", "x"), propulsion: "turbojet" },
      { ...drone("mystery", "x"), propulsion: "Unknown" },
    ]);
    const mapped = repo.search("", { propulsionIds: ["none"] }).map((d) => d.id);
    expect(mapped).toContain("mystery");
    expect(mapped).not.toContain("jet");
  });
});
