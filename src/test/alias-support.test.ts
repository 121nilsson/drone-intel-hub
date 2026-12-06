import { describe, expect, it } from "vitest";
import {
  aliasGate,
  aliasSupport,
  statesEquivalence,
  tiesAliasTo,
  type SupportPost,
} from "@/entities/drone/alias-support";
import type { Drone } from "@/entities/drone/types";

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "IR",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "",
  updatedAt: "",
  ...over,
});

const post = (id: string, outlet: string, text: string, contentHash?: string): SupportPost => ({
  id,
  outlet,
  text,
  ...(contentHash ? { contentHash } : {}),
});

const shahed = drone("shahed-136", "Shahed-136");
const lancet = drone("lancet-3", "Lancet-3");
const own = ["Shahed-136"];

describe("statesEquivalence", () => {
  it("accepts parentheses, a slash and the words reports use", () => {
    for (const between of [" (", " / ", ", also known as ", " (aka ", " він же ", ", відомий як "])
      expect(statesEquivalence(between), between).toBe(true);
  });

  it("rejects lists and anything longer than one statement", () => {
    for (const between of [", ", " and ", " or ", " (Iran) and ", " was launched next to "])
      expect(statesEquivalence(between), between).toBe(false);
    expect(statesEquivalence(" also known as " + "x".repeat(40))).toBe(false);
  });
});

describe("tiesAliasTo", () => {
  it("ties an alias to a name in either order", () => {
    expect(tiesAliasTo("geran-2 (shahed-136) hit kyiv.", "Geran-2", own)).toBe(true);
    expect(tiesAliasTo("shahed-136, also known as geran-2, hit kyiv.", "Geran-2", own)).toBe(true);
  });

  it("does not tie two names that are only listed together", () => {
    expect(tiesAliasTo("shahed-136 and geran-2 were launched.", "Geran-2", own)).toBe(false);
    expect(tiesAliasTo("shahed-136, geran-2 and lancet-3 were seen.", "Geran-2", own)).toBe(false);
  });

  it("matches whole words only", () => {
    expect(tiesAliasTo("geran-22 (shahed-136) hit kyiv.", "Geran-2", own)).toBe(false);
  });
});

describe("aliasSupport and aliasGate", () => {
  const claim = { alias: "Geran-2" };
  const two = [
    post("p1", "Militarnyi", "Geran-2 (Shahed-136) struck Kyiv overnight."),
    post("p2", "TWZ", "Iran's Shahed-136, also known as Geran-2, was used again."),
  ];

  it("passes when two independent sources tie the alias to the system", () => {
    const s = aliasSupport("Geran-2", own, [lancet], two);
    expect(s).toMatchObject({ reports: 2, equivalenceSources: 2, rivalSources: 0 });
    expect(s.quotes).toHaveLength(2);
    expect(aliasGate(claim, shahed, s)).toEqual({ pass: true, reasons: [] });
  });

  it("does not count one outlet twice, nor a repost of the same text", () => {
    const sameOutlet = [two[0]!, post("p3", "Militarnyi", "Geran-2 (Shahed-136) again.")];
    const a = aliasSupport("Geran-2", own, [], sameOutlet);
    expect(a.equivalenceSources).toBe(1);
    expect(aliasGate(claim, shahed, a).pass).toBe(false);

    const hash = "0".repeat(16);
    const repost = [
      post("p1", "Militarnyi", "Geran-2 (Shahed-136) struck.", hash),
      post("p2", "Other Feed", "Geran-2 (Shahed-136) struck.", hash),
    ];
    expect(aliasSupport("Geran-2", own, [], repost).equivalenceSources).toBe(1);
  });

  it("does not pass on posts that only list the two names", () => {
    const listed = [
      post("p1", "Militarnyi", "Shahed-136 and Geran-2 were launched."),
      post("p2", "TWZ", "Shahed-136, Geran-2 and Lancet-3 were seen."),
    ];
    const s = aliasSupport("Geran-2", own, [lancet], listed);
    expect(s.equivalenceSources).toBe(0);
    expect(aliasGate(claim, shahed, s).pass).toBe(false);
  });

  it("is blocked by one source tying the alias to another catalogue system", () => {
    const rival = post("p3", "Rybar", "Geran-2 (Lancet-3) was hit by air defence.");
    const s = aliasSupport("Geran-2", own, [lancet], [...two, rival]);
    expect(s.rivals).toEqual(["lancet-3"]);
    const gate = aliasGate(claim, shahed, s);
    expect(gate.pass).toBe(false);
    expect(gate.reasons.join(" ")).toMatch(/another system/);
  });

  it("refuses a class phrase, a family name and another entry's own name", () => {
    const strong = aliasSupport("Geran-2", own, [], two);
    expect(aliasGate({ alias: "attack drones" }, shahed, strong).pass).toBe(false);
    expect(aliasGate({ ...claim, conflictWithDroneIds: ["lancet-3"] }, shahed, strong).pass).toBe(
      false,
    );
    const f35a = drone("f-35a", "F-35A");
    expect(aliasGate({ alias: "F-35" }, f35a, strong).pass).toBe(false);
  });
});

describe("a short form of the system's own name", () => {
  const hammer = drone("aasm-hammer", "AASM Hammer");
  const own = ["AASM Hammer"];
  const reports = [
    post("1", "Militarnyi", "France sent more AASM Hammer kits. The Hammer has a range of 70 km."),
    post("2", "TWZ", "The AASM Hammer is guided. Pilots say the Hammer is hard to jam."),
    post("3", "Defense News", "The Hammer was used again."),
  ];

  it("is supported by independent reports that use both forms, with no statement of equivalence", () => {
    const support = aliasSupport("Hammer", own, [lancet], reports);
    expect(support.shortFormOf).toBe("AASM Hammer");
    expect(support.equivalenceSources).toBe(2);
    expect(aliasGate({ alias: "Hammer" }, hammer, support).pass).toBe(true);
  });

  it("does not count a report that only names the full name", () => {
    const support = aliasSupport(
      "Hammer",
      own,
      [],
      [post("1", "A", "The AASM Hammer is guided."), post("2", "B", "The AASM Hammer is cheap.")],
    );
    expect(support.equivalenceSources).toBe(0);
  });

  it("is blocked when another entry answers to a name that carries it", () => {
    const rival = drone("hammer-ugv", "Hammer UGV");
    const support = aliasSupport("Hammer", own, [rival], reports);
    expect(support.rivalSources).toBe(1);
    expect(aliasGate({ alias: "Hammer" }, hammer, support).pass).toBe(false);
  });

  it("needs a name long enough to stand for the system", () => {
    const small = aliasSupport("AA", ["AA Hammer"], [], reports);
    expect(small.shortFormOf).toBeUndefined();
  });
});
