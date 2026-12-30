import { describe, expect, it } from "vitest";
import { verifyClaim, VERIFIER_VERSION } from "@/entities/drone/verification";
import { sentencesOf } from "@/entities/drone/verification-evidence";
import { figureOfAnother } from "@/entities/drone/verification-foreign";
import type {
  ClaimVerification,
  Drone,
  SpecAttribute,
  SpecClaim,
  VerificationKind,
} from "@/entities/drone/types";

const AT = "2026-12-12T12:00:00.000Z";

const claim = (evidence: string): SpecClaim =>
  ({
    id: crypto.randomUUID(),
    value: 40,
    source: "a",
    date: "2026-12-01T00:00:00.000Z",
    evidence,
    sourceId: "p1",
    normalized: { raw: "40 km", canonicalValue: 40, canonicalUnit: "km", confidence: 1 },
  }) as SpecClaim;

const range = (claims: SpecClaim[]): SpecAttribute => ({
  key: "range_max",
  label: "range_max",
  unit: "km",
  semantic: "range.max",
  canonicalUnit: "km",
  discoveredBy: "ai",
  claims,
});

const drone = (id: string, name: string, specs: SpecAttribute[] = []): Drone =>
  ({
    id,
    name,
    aliases: [],
    domain: "Air",
    origin: "US",
    operators: [],
    propulsion: "Unknown",
    summary: "",
    specs,
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: "",
    updatedAt: "",
  }) as unknown as Drone;

/** The identity check for `evidence` filed under `held`, with `catalog` as the other systems. */
function identity(evidence: string, held: string, others: string[]) {
  const c = claim(evidence);
  const s = range([c]);
  const d = drone("held", held, [s]);
  const catalog = [d, ...others.map((n, i) => drone(`other-${i}`, n))];
  const v = verifyClaim({ drone: d, spec: s, claim: c, text: evidence, catalog, at: AT }) as
    ClaimVerification | undefined;
  return v!.checks.find((x) => x.kind === ("identity" as VerificationKind))!;
}

describe("a shorter system named only inside this system's own longer name is not a second system", () => {
  it("passes a sentence naming Viper Shield when the catalogue also has VIPER", () => {
    const c = identity("Viper Shield has a range of 40 km.", "Viper Shield", ["VIPER"]);
    expect(c).toMatchObject({ verdict: "pass", applicable: true });
  });

  it("passes a numbered model when the bare base name is another entry", () => {
    expect(identity("The Geran-5 has a range of 40 km.", "Geran-5", ["Geran"])).toMatchObject({
      verdict: "pass",
    });
  });

  it("is still ambiguous when the shorter name is also used on its own in the sentence", () => {
    const c = identity("Geran-5 and the older Geran both reach 40 km.", "Geran-5", ["Geran"]);
    expect(c.verdict).toBe("uncertain");
    expect(c.detail).toContain("names both");
  });

  it("is still ambiguous when the claim is filed under the bare name and the sentence names the numbered one", () => {
    // The longer name is the other entry's: the figure may belong to Geran-5, not to Geran.
    const c = identity("The Geran-5 has a range of 40 km.", "Geran", ["Geran-5"]);
    expect(c.verdict).toBe("uncertain");
  });

  it("is still ambiguous when two entries answer to the very same name", () => {
    const c = identity("The Viper has a range of 40 km.", "Viper", ["Viper"]);
    expect(c.verdict).toBe("uncertain");
  });

  it("still doubts a sentence that names an unrelated system", () => {
    const c = identity("The Lancet has a range of 40 km.", "Viper Shield", ["VIPER", "Lancet"]);
    expect(c).toMatchObject({ verdict: "uncertain", rule: "identity.other_named" });
  });

  it("moves the verifier version so the catalogue is re-judged", () => {
    expect(VERIFIER_VERSION).not.toBe("deterministic-19");
  });
});

/** The identity check of a claim quoted from a longer post, filed under a system with aliases. */
function inPost(
  text: string,
  evidence: string,
  held: Drone,
  others: Drone[],
  over: Partial<SpecClaim> = {},
) {
  const c = { ...claim(evidence), ...over };
  const s = range([c]);
  const d = { ...held, specs: [s] };
  const v = verifyClaim({ drone: d, spec: s, claim: c, text, catalog: [d, ...others], at: AT }) as
    ClaimVerification | undefined;
  return v!.checks.find((x) => x.kind === ("identity" as VerificationKind))!;
}

const named = (id: string, name: string, ...aliases: string[]) => ({ ...drone(id, name), aliases });

describe("this system's name in another spelling is not a second system", () => {
  it.each([
    ["The Geran 3 has a range of 40 km.", "Geran-3", "Geran"],
    ["The APKWS II has a range of 40 km.", "APKWS-II", "APKWS"],
    ["LOCUST® X3 has a range of 40 km.", "LOCUST X3", "LOCUST"],
    ["«Молнія-13» має дальність 40 км.", "Molniya-13", "Molniya"],
    ["Дальність «Упир-К» 40 км.", "Upyr-K", "Upyr"],
  ])("%s", (text, held, shorter) => {
    expect(identity(text, held, [shorter])).toMatchObject({ rule: "identity.direct" });
  });

  it.each([
    // The shorter name also stands on its own.
    ["The Geran 3 and the older Geran both reach 40 km.", "Geran-3", "Geran"],
    // Another model of the family.
    ["The Geran 3 and Geran 4 both reach 40 km.", "Geran-3", "Geran"],
    // A date, a count and a measure make no model of the word before them.
    ["Герани 5 ноября пролетели 40 км, как и Герань-5.", "Geran-5", "Geran"],
    ["They fired the Geran 5 times over 40 km, and the Geran-5 once.", "Geran-5", "Geran"],
    // Punctuation between: not one name.
    ["Unlike the Geran, 3 Geran-3 flew 40 km.", "Geran-3", "Geran"],
  ])("still holds: %s", (text, held, shorter) => {
    expect(identity(text, held, [shorter]).verdict).toBe("uncertain");
  });
});

describe("an entry for several models is no second system beside one of them", () => {
  const group = named("group", "Shahed-131/136/238");
  const s131 = named("s131", "Shahed-131");

  it("passes a sentence that names only the claim's own model", () => {
    const text = "The Shahed-131 has a range of 40 km.";
    expect(inPost(text, text, s131, [group])).toMatchObject({ rule: "identity.direct" });
  });

  it.each([
    "The Shahed-131 and 136 have a range of 40 km.",
    "The Shahed-131/136/238 has a range of 40 km, the Shahed-131 less.",
  ])("still holds: %s", (text) => {
    expect(inPost(text, text, s131, [group]).verdict).toBe("uncertain");
  });
});

describe("a footnote mark ends its sentence", () => {
  const s136 = named("s136", "Geran-2", "Shahed-136");
  const s131 = named("s131", "Shahed-131");

  it.each(["15", "15,16", "[15]", " [15][16]"])("after a stop: %s", (mark) => {
    const text = `The Shahed-136 has a range of 40 km.${mark} The Shahed-131 has a range of 9 km.`;
    const own = "The Shahed-136 has a range of 40 km";
    expect(inPost(text, own, s136, [s131])).toMatchObject({ rule: "identity.direct" });
    // And the figure of the sentence before is not the next system's.
    expect(inPost(text, own, s131, [s136])).toMatchObject({ rule: "identity.other_named" });
  });

  it.each(["No.5 The", "Mk.2 The", "v.2 The", "Рис.3 The", "2.5 The"])("but not in %s", (words) => {
    expect(sentencesOf(`See ${words} drone flew`)).toHaveLength(1);
  });
});

describe("a figure of what this system is set beside", () => {
  const geran3 = named("g3", "Geran-3");
  const geran = named("g", "Geran");
  const text =
    "The Geran 3 cruise speed is around 370 km while that of the G4 is between 35 and 40 km, depending on circumstances.";

  it("is held when it stands after the words", () => {
    const c = inPost(text, text, geran3, [geran], { raw: "and 40 km" });
    expect(c).toMatchObject({ rule: "identity.subject_shift", verdict: "uncertain" });
  });

  it("leaves this system's own figure before them", () => {
    const c = inPost(text, text, geran3, [geran], { raw: "around 370 km" });
    expect(c).toMatchObject({ rule: "identity.direct" });
  });

  it.each([
    "The range of the Tyr is 9 km while that of the Geran-3 is 40 km.",
    "Compared to that of the G4, the Geran-3 range is 40 km.",
    "The Geran-3 range, against that of the G4, is 40 km.",
  ])("leaves %s", (own) => {
    expect(inPost(own, own, geran3, [geran], { raw: "40 km" })).toMatchObject({
      rule: "identity.direct",
    });
  });
});

describe("what the review of version 34 got through", () => {
  it.each([
    ["The Geran 2,500 km range worries Kyiv.", "Geran-2", "Geran", "2,500 km"],
    ["The Geran 2 500 km range worries Kyiv.", "Geran-2", "Geran", "2 500 km"],
    ["The Geran 3.5 m wingspan is large.", "Geran-3", "Geran", "3.5 m"],
    ["The Lancet 3-kg warhead is small.", "Lancet-3", "Lancet", "3-kg"],
    ["The Lancet 3 kilogram warhead is small.", "Lancet-3", "Lancet", "3 kilogram"],
    ["Of the Geran 3 drones reached a range of 40 km.", "Geran-3", "Geran", "40 km"],
    ["The Geran 3 and 5 have a range of 40 km.", "Geran-3", "Geran", "40 km"],
    ["The Geran 3/5 has a range of 40 km.", "Geran-3", "Geran", "40 km"],
    ["The Viper 2 has a range of 40 km.", "Wiper-2", "Viper", "40 km"],
    ["Випер-2 имеет дальность 40 км.", "Wiper-2", "Viper", "40 км"],
    ["The Geran 3 May raid had a range of 40 km.", "Geran-3", "Geran", "40 km"],
    ["Shot down: Geran 3, Lancet 5, at a range of 40 km.", "Geran-3", "Geran", "40 km"],
    ["At a range of 40 km they shot down Orlan 5 and Lancet 3.", "Lancet-3", "Lancet", "40 km"],
    ["Of the Geran 3 can reach a range of 40 km.", "Geran-3", "Geran", "40 km"],
    ["The Mavic 3 Pro has a range of 40 km.", "Mavic-3", "Mavic", "40 km"],
  ])("holds a number that is no model: %s", (text, held, shorter, raw) => {
    const c = inPost(text, text, named("held", held), [named("other", shorter)], { raw });
    expect(c.verdict).toBe("uncertain");
  });

  it.each([
    ["The Shahed-131 is smaller, the Shahed-136 has a range of 40 km.", "Shahed-131", "/136/238"],
    ["Шахед-131 менший, а Шахед-238 має дальність 40 км.", "Shahed-131", "/136/238"],
    ["The Orlan-10 is smaller and the Orlan-30 has a range of 40 km.", "Orlan-10", "/30"],
    ["The Orlan-10 and 30 have a range of 40 km.", "Orlan-10", "/30"],
    ["The Kh-59 is older and the Kh-69 has a range of 40 km.", "Kh-59", "/69"],
  ])("holds a group's other model: %s", (text, held, rest) => {
    const c = inPost(text, text, named("held", held), [named("group", held + rest)]);
    expect(c.verdict).toBe("uncertain");
  });

  it.each([
    "Gen.3",
    "Blk.3",
    "Sept.15",
    "U.S.15",
    "NO.5",
    "No.12,13",
    "p.12",
    "cal.50",
    "г.5",
    "Block.3",
    "type.3",
    "March.15",
    "page.12",
    "p.m.15",
    "модель.3",
    "марта.15",
  ])("does not end a sentence at %s", (mark) => {
    expect(sentencesOf(`The Shahed-131, unlike the ${mark} Shahed-136, flies.`)).toHaveLength(1);
  });

  it.each([
    "The Geran-3 radar tracks its own drones and those of the enemy at a range of 40 km.",
    "The Geran-3 is fast. Compared to that of the G4 its range is 40 km.",
    "The Geran-3 is fast, and while that of the G4 is unknown its range is 40 km.",
  ])("leaves this system's own figure: %s", (text) => {
    const c = inPost(text, text, named("g3", "Geran-3"), [], { raw: "40 km" });
    expect(c.rule).not.toBe("identity.subject_shift");
  });

  it("reads 'that of its predecessor' as another", () => {
    const text = "The Geran-3 range is 9 km while that of its predecessor is 40 km.";
    const c = inPost(text, text, named("g3", "Geran-3"), [], { raw: "40 km" });
    expect(c.rule).toBe("identity.subject_shift");
  });

  it("does not find 5 km in 15 km", () => {
    const text = "The Geran-3 range is 15 km while that of the G4 is 5 km.";
    const c = inPost(text, text, named("g3", "Geran-3"), [], { raw: "5 km" });
    expect(c.rule).toBe("identity.subject_shift");
  });

  it("reads hostile text in time that grows with its length", () => {
    const start = performance.now();
    figureOfAnother("geran-3 while that of the g4 " + "40 km ".repeat(20_000), "40 km", [
      "Geran-3",
    ]);
    sentencesOf("The drone flew km." + " [1]".repeat(30_000));
    sentencesOf("The drone flew km." + "1,".repeat(60_000));
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
