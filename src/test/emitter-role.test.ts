import { describe, expect, it } from "vitest";
import type { Drone } from "@/entities/drone/types";
import {
  gnssKnown,
  linkExposure,
  segmentStatus,
  spectrumCover,
  spectrumEntries,
} from "@/entities/normalization/spectrum-bands";

const system = (name: string, rf: Drone["rf"], over: Partial<Drone> = {}): Drone => ({
  id: name,
  name,
  aliases: [],
  domain: "Air",
  origin: "XX",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf,
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "",
  updatedAt: "",
  ...over,
});
const kinds = (d: Drone) => spectrumEntries([d]).map((e) => e.kind);
const bare = (band: string, freqMHz?: [number, number]): Drone["rf"] => [
  { band, role: "unknown", ...(freqMHz ? { freqMHz } : {}) },
];

// Names, bands and first sentences as the catalogue holds them.
describe("what a band is used for, read from what the system is", () => {
  it("reads a jammer from the system's name when the band does not say so", () => {
    const pod = system(
      "AN/ALQ-249 Next Generation Jammer Mid-Band",
      bare("2 to 6 GHz", [2000, 6000]),
    );
    expect(kinds(pod)).toEqual(["jammer"]);
  });

  it("reads a detector from how the report introduces it", () => {
    const chuika = system("Чуйка 3 plus", bare("900–2200 МГц"), {
      summary: "BlueBird Tech представила детектор дронів «Чуйка 3 plus» з розширеним діапазоном",
    });
    expect(kinds(chuika)).toEqual(["detector"]);
  });

  it("finds the name in its quotes, and without its model number", () => {
    const infauna = system("РБ-531Б «Инфауна»", bare("УКХ (VHF)"), {
      summary: "У Малі помітили російський комплекс РЕБ «Инфауна»",
    });
    const wingman = system("Wingman 103", bare("2.4_GHz"), {
      summary: "Данська MyDefence забезпечила Україну 2000 детекторами дронів Wingman",
    });
    expect(kinds(infauna)).toEqual(["jammer"]);
    expect(kinds(wingman)).toEqual(["detector"]);
  });

  it("reads a radar from the sentences its scope rests on", () => {
    const quote = { postId: "p", scope: "counter_uas" as const, passage: "the TRML-4D radar" };
    const radar = system("TRML-4D", bare("C band"), {
      scope: "counter_uas",
      scopeAuto: { quotes: [quote] } as never,
    });
    expect(kinds(radar)).toEqual(["radar"]);
  });

  it("does not take a word elsewhere in the report for what the system is", () => {
    const drone = system("AS-H1", bare("2.4 GHz", [2400, 2400]), {
      summary: "Disaster relief drones fly in Tokyo. A jammer was tested at the same site.",
    });
    expect(kinds(drone)).toEqual(["unstated"]);
  });

  it("keeps a jammer's GNSS band out of the systems that rely on GNSS", () => {
    const quasar = system("Квазар Д", [{ band: "GNSS", role: "gnss" }], {
      summary: "TAF Industries представила новий РЕБ «Квазар Д»",
    });
    const adrian = system("ADRIAN", [{ band: "GNSS", role: "gnss" }], {
      summary: "ADRIAN is a C-UAS solution designed to detect UAVs",
    });
    const lancet = system("Lancet-3", [{ band: "L1", role: "gnss" }]);
    const known = gnssKnown(spectrumEntries([quasar, adrian, lancet]));
    expect(known.relies.map((e) => e.system)).toEqual(["Lancet-3"]);
    expect(known.systems).toBe(1);
  });

  it("keeps a stated uplink and a named network as the system's own link", () => {
    const own = system("Jammer carrier", [{ band: "UHF", role: "uplink" }, ...bare("Starlink")], {
      name: "Geran-5",
    });
    expect(kinds(own)).toEqual(["link", "link"]);
  });
});

describe("the frequency of a band", () => {
  it("is read from a label in Cyrillic units", () => {
    expect(spectrumEntries([system("D", bare("900–2200 МГц"))])[0]!.freqMHz).toEqual([900, 2200]);
  });

  it("counts a system once, and leaves out a fiber link, which needs none", () => {
    const placed = system("A", [...bare("2.4 GHz", [2400, 2400]), ...bare("LTE")]);
    const unplaced = system("B", bare("X-band"));
    const fiber = system("C", [{ band: "Fiber optic", role: "tether" }]);
    expect(spectrumCover(spectrumEntries([placed, unplaced, fiber]))).toEqual({
      withFrequency: ["A"],
      without: ["B"],
    });
  });
});

describe("an evasion gap", () => {
  const uplink = system("Uplink", [{ band: "1.3 GHz", role: "uplink", freqMHz: [1300, 1310] }]);
  const lband = (drones: Drone[]) =>
    segmentStatus(spectrumEntries(drones)).find((s) => s.segment.id === "lband")!;

  it("is not claimed where no jammer is on record", () => {
    expect(lband([uplink])).toMatchObject({ evasionGap: false, jammers: [] });
    expect(lband([uplink]).linkGaps).toHaveLength(1);
  });

  it("is claimed against the jammers that are", () => {
    const jammer = system("J", [{ band: "jammer", role: "unknown", freqMHz: [1200, 1250] }]);
    expect(lband([uplink, jammer]).evasionGap).toBe(true);
    expect(linkExposure(uplink, spectrumEntries([uplink, jammer]))[0]!.exposure).toBe("evades");
  });
});
