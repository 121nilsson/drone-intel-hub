import { describe, expect, it } from "vitest";
import { claimGrade } from "@/entities/drone/claim-review";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { claimReason } from "@/entities/drone/unconfirmed-reason";
import { verifyClaim } from "@/entities/drone/verification";
import { AT, claim, drone, spec } from "./verifier-rule-cases";

/** Figures of something the system carries, and figures no reader's vote can make its own. */

const k7 = drone("k7", "Kestrel K7");
const verdict = (
  text: string,
  semantic: string,
  raw: string,
  unit: string,
  over: Partial<Drone> = {},
  quote = text,
) => {
  const c = claim({ raw, value: Number(/\d+/.exec(raw)![0]), evidence: quote, sourceId: "p" });
  const v = verifyClaim({
    drone: { ...k7, ...over },
    spec: spec(semantic, unit, [c]),
    claim: c,
    text,
    at: AT,
  })!;
  return v.checks.find((k) => k.kind === "identity")!.rule;
};

describe("a figure of something the system carries", () => {
  it.each([
    ["The Kestrel K7 carries the MAM-L missile with a range of 8 km.", "range.max", "8 km", "km"],
    ["The Kestrel K7 can fire guided missiles with a range of 8 km.", "range.max", "8 km", "km"],
    ["The Kestrel K7 carries missiles that fly at 900 km/h.", "speed.max", "900 km/h", "km/h"],
    ["The Kestrel K7 is powered by an engine that weighs 8 kg.", "weight.total", "8 kg", "kg"],
    ["The Kestrel K7 is mounted on a truck with a range of 500 km.", "range.max", "500 km", "km"],
    ["Kestrel K7 несе ракету з дальністю 8 км.", "range.max", "8 км", "km"],
    ["Kestrel K7 озброєний ракетами, які мають дальність 8 км.", "range.max", "8 км", "km"],
    ["Kestrel K7 несёт ракету с дальностью 8 км.", "range.max", "8 км", "km"],
    ["Kestrel K7 оснащён двигателем, который весит 8 кг.", "weight.total", "8 кг", "kg"],
  ])("is not the system's: %s", (text, semantic, raw, unit) => {
    expect(verdict(text, semantic, raw, unit)).toBe("identity.carried");
  });

  it.each([
    ["The Kestrel K7, armed with two missiles, has a range of 80 km.", "range.max", "80 km", "km"],
    ["The Kestrel K7 carries missiles and has a range of 80 km.", "range.max", "80 km", "km"],
    ["The Kestrel K7 can carry a missile over 80 km.", "range.max", "80 km", "km"],
    ["The Kestrel K7 missile has a range of 80 km.", "range.max", "80 km", "km"],
    ["The Kestrel K7 carries a missile that lets it strike at 80 km.", "range.max", "80 km", "km"],
    ["The Kestrel K7 carries a warhead with a weight of 8 kg.", "payload.warhead", "8 kg", "kg"],
    ["The Kestrel K7 has an engine with a top speed of 80 km/h.", "speed.max", "80 km/h", "km/h"],
    ["Kestrel K7, озброєний ракетами, має дальність 80 км.", "range.max", "80 км", "km"],
    ["Kestrel K7 несёт ракеты и имеет дальность 80 км.", "range.max", "80 км", "km"],
  ])("is the system's own: %s", (text, semantic, raw, unit) => {
    expect(verdict(text, semantic, raw, unit)).toBe("identity.direct");
  });

  it("is held where the sentence before names the system, too", () => {
    const quote = "It carries the MAM-L missile with a range of 8 km.";
    const text = `The Kestrel K7 is a tactical drone. ${quote}`;
    expect(verdict(text, "range.max", "8 km", "km", {}, quote)).toBe("identity.carried");
  });

  it("leaves an air-defence system the range of what it fires", () => {
    const text = "The Kestrel K7 fires interceptor missiles with a range of 80 km.";
    expect(verdict(text, "range.engagement", "80 km", "km")).toBe("identity.direct");
    expect(verdict(text, "range.max", "80 km", "km", { scope: "counter_uas" })).toBe(
      "identity.direct",
    );
    expect(verdict(text, "range.max", "80 km", "km", { flightProfile: "ballistic" })).toBe(
      "identity.direct",
    );
    expect(verdict(text, "range.max", "80 km", "km")).toBe("identity.carried");
  });
});

/** A claim as the second reader left it: supported, and holding a vote. */
const read = (s: SpecAttribute, c: SpecClaim, name: string, text: string): SpecClaim => ({
  ...c,
  verification: verifyClaim({ drone: drone("d", name), spec: s, claim: c, text, at: AT })!,
  entailment: {
    verdict: "supported",
    vote: true,
    independence: "checked",
  } as unknown as NonNullable<SpecClaim["entailment"]>,
});

describe("the second reader's vote", () => {
  // The ten claims it had confirmed past such a rule on 2026-12-25, by their wording. All wrong.
  it.each([
    ["Talon", "development_time", "min", "less than 24 months", "They flew Talon in %"],
    ["Deluge", "warhead", "kg", "standard", "Deluge uses a % warhead."],
    ["Raid Hunter", "engagement_range", "km", "short-range", "Raid Hunter is a % interceptor."],
    ["POINT@AIR", "detection_range", "km", "long-range", "POINT@AIR provides % detection."],
    ["HERO 120", "range", "km", "mid-range", "The HERO 120 is a % design aimed at vehicles."],
    ["AIM-9X", "quantity", undefined, "400", "Qatar wants % AIM-9X missiles."],
    ["HARM", "quantity", undefined, "100", "The deal covers % HARM missiles."],
    ["PAC-3 MSE", "missiles", undefined, "620", "The order is for % PAC-3 MSE missiles."],
    ["Patriot", "missiles", undefined, "400", "The army ordered % missiles for Patriot."],
    ["Patriot", "missiles", undefined, "around 400", "Deliveries of % missiles for Patriot."],
  ])("does not confirm %s, %s", (name, key, unit, raw, wording) => {
    const text = wording.replace("%", raw);
    const c = claim({ raw, value: raw, evidence: text, sourceId: "p" });
    const judged = read(spec(key, unit, [c], key), c, name, text);
    expect(judged.verification!.state).toBe("uncertain");
    expect(claimGrade(judged)).toBe("unconfirmed");
    // Said as what it is: no answer of the reader is awaited.
    expect(claimReason(judged)?.waitsFor).toBe("new_report");
  });

  it("does not confirm a carried thing's figure", () => {
    const text = "The Talon carries a missile with a range of 8 km.";
    const c = claim({ raw: "8 km", value: 8, evidence: text, sourceId: "p" });
    const judged = read(spec("range.max", "km", [c]), c, "Talon", text);
    expect(claimGrade(judged)).toBe("unconfirmed");
    expect(claimReason(judged)?.why).toContain("something the system carries");
  });

  it("still settles whose figure it is, a plan, and a number in words", () => {
    const grade = (text: string, raw: string, key: string, unit: string, name = "Talon") => {
      const c = claim({ raw, value: raw, evidence: text, sourceId: "p" });
      const judged = read(spec(key, unit, [c], key), c, name, text);
      return [judged.verification!.state, claimGrade(judged)];
    };
    expect(grade("It will have a range of 80 km.", "80 km", "range", "km")).toEqual([
      "uncertain",
      "confirmed",
    ]);
    const words = "The Talon is expected to have an endurance of eight hours.";
    expect(grade(words, "eight hours", "endurance", "h")).toEqual(["uncertain", "confirmed"]);
  });
});
