import { describe, expect, it } from "vitest";
import { entryMeant } from "@/entities/drone/shared-name";
import type { Drone } from "@/entities/drone/types";
import { organisationReader } from "@/entities/link-graph/organisations";
import { contractsForDrone } from "@/entities/procurement/match";
import { procurementSystemRefs } from "@/entities/procurement/presentation";
import { withEntryMeant } from "@/shared/infra/ingest/pipeline-internal";
import { deal, drone } from "./link-graph-fixtures";

/** Two entries with one name. The sentences are from the live database, 2026-12-29. */

const babaYaga = drone("baba-yaga", {
  name: "Baba Yaga",
  aliases: ["Vampire", "Баба Яга"],
  manufacturer: "SkyFall",
});
const vampire = drone("vampire", {
  name: "VAMPIRE",
  aliases: ["VAMPIRE counter-drone system"],
  manufacturer: "L3Harris",
  origin: "US",
});
const catalog: Drone[] = [babaYaga, vampire];
const meant = (post: string, matched: Drone, among = catalog) =>
  entryMeant(matched, post, among).id;

describe("which of two entries a shared name means", () => {
  it.each([
    ["ЗРК VAMPIRE: L3Harris випробувала ракету з радіочастотною головкою самонаведення", "vampire"],
    ["Dozens of VAMPIRE rocket systems are heading to the Middle East", "vampire"],
    ["A heavy Vampire hexacopter struck a russian ammunition cache near Dvorichan", "baba-yaga"],
    ["SkyFall presented the VAMPIRE K2, a heavy bomber", "baba-yaga"],
    ["Пополнили свой трофейный парк тяжёлым дроном противника «Вампир»", "baba-yaga"],
    ['Heavy "Vampir" UAVs operated by the National Guard', "baba-yaga"],
    ["The bomber Baba Yaga, unlike the VAMPIRE of L3Harris, is a drone", "baba-yaga"],
  ])("%s", (post, id) => {
    expect(meant(post, babaYaga)).toBe(id);
    if (!post.includes("Baba Yaga")) expect(meant(post, vampire)).toBe(id);
  });

  it("keeps the match where the maker of neither, or of both, is named and the spelling is one", () => {
    const [a, b] = [
      drone("a", { name: "Banderol", manufacturer: "Kronstadt", aliases: ["Dan-T"] }),
      drone("b", { name: "Dan", manufacturer: "Kazan OKB Sokol", aliases: ["Dan-T"] }),
    ];
    expect(meant("Dan-T was launched from a helicopter", a, [a, b])).toBe("a");
    expect(meant("Dan-T by Kronstadt or Kazan OKB Sokol", b, [a, b])).toBe("b");
  });

  it("does not read a silent post as the other where the match has no maker and the name is an alias", () => {
    const [kh22, kh32] = [
      drone("kh-22", { name: "Kh-22", aliases: ["X-22"] }),
      drone("kh-32", { name: "Kh-32", aliases: ["X-22"], manufacturer: "Raduga" }),
    ];
    expect(meant("X-22 of Raduga hit Kyiv", kh22, [kh22, kh32])).toBe("kh-22");
  });

  it("keeps the match where the post does not have the shared name", () => {
    expect(meant("The US Army ordered more counter-drone rocket launchers", vampire)).toBe(
      "vampire",
    );
    expect(meant("Ukrainian heavy bombers struck. L3Harris radios were used.", babaYaga)).toBe(
      "baba-yaga",
    );
  });

  it("does not move on a word of the other's maker", () => {
    const [a, b] = [
      drone("an-196", { name: "An-196", aliases: ["Лютий"], manufacturer: "Antonov" }),
      drone("fp-1", { name: "FP-1", aliases: ["Лютий"], manufacturer: "Fire Point" }),
    ];
    expect(meant("«Лютий» hit the refinery. Fire broke out at the depot.", a, [a, b])).toBe(
      "an-196",
    );
    expect(meant("«Лютий» of Fire Point hit the refinery.", a, [a, b])).toBe("fp-1");
  });

  it("reads no acronym in a headline all in capitals", () => {
    const post = "UKRAINIAN VAMPIRE DRONE BURNS RUSSIAN TANK";
    expect(meant(post, babaYaga)).toBe("baba-yaga");
    expect(meant(post, vampire)).toBe("vampire");
    expect(meant(post + "\nThe Vampire dropped two mines.", vampire)).toBe("baba-yaga");
  });

  it("moves every match of a reading, and never two onto one entry", () => {
    const e = {
      aliases: [],
      operators: [],
      specs: [],
      rfBands: [],
      confidence: 0.9,
      rationale: "",
      matchId: "baba-yaga",
      systems: [{ name: "VAMPIRE", matchId: "baba-yaga" }],
      systemExtractions: [{ name: "VAMPIRE", matchId: "baba-yaga", specs: [] }],
    } as never;
    const post = "L3Harris delivered 35 VAMPIRE systems";
    const moved = withEntryMeant(e, post, catalog);
    expect([moved, ...moved.systems!, ...moved.systemExtractions!].map((s) => s.matchId)).toEqual([
      "vampire",
      "vampire",
      "vampire",
    ]);
    const both = {
      ...(e as object),
      systems: [
        { name: "Vampire", matchId: "baba-yaga" },
        { name: "VAMPIRE", matchId: "vampire" },
      ],
    } as never;
    expect(withEntryMeant(both, post, catalog)).toBe(both);
    const third = drone("third", { name: "Third", aliases: ["Vampire"], manufacturer: "Acme" });
    const two = {
      ...(e as object),
      systems: [
        { name: "Vampire", matchId: "baba-yaga" },
        { name: "K2", matchId: "third", variantOf: "baba-yaga" },
      ],
      systemExtractions: [],
    } as never;
    const res = withEntryMeant(two, post, [...catalog, third]);
    expect(res.systems!.map((s) => s.matchId)).toEqual(["vampire", "third"]);
    expect(res.systems![1]!.variantOf).toBe("vampire");
  });
});

describe("a deal and a name two entries have", () => {
  const theirs = deal("us", { systemIds: ["vampire"], systemNames: ["VAMPIRE"] });
  const ours = deal("ua", { systemIds: ["baba-yaga"], systemNames: ["Vampire"] });
  const unfiled = deal("un", { systemNames: ["Vampire"] });
  const ids = (d: Drone) =>
    contractsForDrone([theirs, ours, unfiled], d, catalog)
      .map((p) => p.id)
      .sort();

  it("is listed under the entry it has by id, and by name only where no id says whose name it is", () => {
    expect(ids(vampire)).toEqual(["un", "us"]);
    expect(ids(babaYaga)).toEqual(["ua", "un"]);
  });

  it("names one system", () => {
    for (const among of [catalog, [vampire, babaYaga]]) {
      expect(procurementSystemRefs(ours, among).map((r) => r.id)).toEqual(["baba-yaga"]);
      expect(procurementSystemRefs(theirs, among).map((r) => r.id)).toEqual(["vampire"]);
    }
  });

  it("is listed under an entry whose merged-away member it has by id", () => {
    const group = { ...vampire, id: "kept", viewOf: ["kept", "vampire"] };
    expect(contractsForDrone([theirs], group, [babaYaga, group]).map((p) => p.id)).toEqual(["us"]);
    const both = deal("both", { systemIds: ["vampire", "baba-yaga"], systemNames: ["VAMPIRE"] });
    expect(contractsForDrone([both], group, [babaYaga, group])).toHaveLength(1);
    expect(procurementSystemRefs(theirs, [babaYaga, group]).map((r) => r.id)).toEqual(["kept"]);
  });
});

describe("a company and its longer name with one short form", () => {
  it("is one organisation", () => {
    const names = [
      "General Atomics",
      "General Atomics (GA-ASI)",
      "General Atomics Aeronautical Systems, Inc. (GA-ASI)",
      "General Atomics Electromagnetic Systems",
    ];
    const read = organisationReader(names);
    expect(new Set(names.slice(0, 3).map(read)).size).toBe(1);
    expect(read(names[3]!)).not.toBe(read(names[0]!));
  });

  it("does not join two companies of one holding, or a name that begins another without it", () => {
    const names = [
      "Almaz (ROSTEC)",
      "Almaz Antey (ROSTEC)",
      "Orbital Systems (ORBS)",
      "Orbital Systems Test",
    ];
    const read = organisationReader(names);
    expect(new Set(names.map(read)).size).toBe(4);
  });
});
