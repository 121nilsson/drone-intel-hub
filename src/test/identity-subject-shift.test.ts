import { describe, expect, it } from "vitest";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { verifyClaim } from "@/entities/drone/verification";
import { diagnoseIdentity, identityCheck } from "@/entities/drone/verification-identity";
import { introducesSubject } from "@/entities/drone/verification-subject";

const AT = "2026-12-18T12:00:00.000Z";

const point = (value: number, unit: string, over: Partial<SpecClaim> = {}): SpecClaim => ({
  id: crypto.randomUUID(),
  value,
  source: "a",
  date: "2026-12-01T00:00:00.000Z",
  evidence: `${value} ${unit}`,
  sourceId: "p1",
  normalized: {
    raw: `${value} ${unit}`,
    canonicalValue: value,
    canonicalUnit: unit,
    confidence: 1,
  },
  ...over,
});

const drone = (
  id: string,
  name: string,
  over: Partial<Drone> = {},
  specs: SpecAttribute[] = [],
): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "IR",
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
  ...over,
});

const shahed = drone("shahed", "Shahed-136", { aliases: ["Geran-2"], cyrillic: "Шахед-136" });
const range = point(2_000, "km", { evidence: "2,000 km" });
const rangeRu = point(2_000, "km", { evidence: "2,000 км" });
const verdictOf = (text: string, claim: SpecClaim = range, d: Drone = shahed) =>
  identityCheck(d, claim, text, [d], AT);

const introduces = (s: string) =>
  introducesSubject(s.toLowerCase(), ["Shahed-136", "Geran-2", "Шахед-136"]);

describe("a sentence that brings in a subject it does not name", () => {
  it.each([
    "A new missile was shown.",
    "Air defence also shot down three missiles.",
    "Russia also showed a jet-powered version.",
    "Russia launched 40 drones overnight.",
    "Drones hit Odesa overnight.",
    "The army launched drones from Kursk.",
    "Shahed-136 launches rose again, and a new missile was shown.",
    "Unlike other drones, the Shahed-136 is cheap.",
    "A jet-powered version of the Shahed-136 was shown.",
    "Также показали новую ракету.",
    "ЗСУ збили ракету над Києвом.",
    "Росія показала модифікацію.",
    "The latest system was shown in Tehran.",
    // Named, but by a designation the catalogue does not hold.
    "Iran also unveiled the Shahed-238.",
    "The Shahed-238 jet drone reaches 600 km/h.",
    "Shahed-136M flies faster.",
    "Russia also launched Gerbera decoys.",
    "Ukrainian FPV drones hunted them.",
  ])("introduces another subject: %s", (s) => {
    expect(introduces(s)).toBe(true);
  });

  it.each([
    "Shahed-136 launches rose again.",
    "The Shahed-136 is an Iranian loitering munition.",
    "Iran unveiled the Shahed-136 loitering munition.",
    "Shahed-136, an Iranian-designed drone, was launched overnight.",
    "Geran-2, the Russian version of the Shahed-136, is widely used.",
    "Russia launched 40 Shahed-136 drones overnight.",
    "Russia launched 90 drones, including Shahed-136, overnight.",
    "The drone carries a 50 kg warhead.",
    "It is a loitering munition.",
    "Drone attacks hit Odesa overnight.",
    "It uses an inertial navigation system.",
    "It is launched with a rocket booster.",
    "Шахед-136 — іранський ударний БПЛА.",
    "Дрон летит со скоростью 185 км/ч.",
    "Атака дронов продолжалась три часа.",
    "Its range is about 2,000 km.",
    "It uses a Mado MD-550 engine.",
    "Powered by a Limbach L550E.",
    "Шахеда-136 збили над Одесою.",
    "Атаки Герани-2 продолжались всю ночь.",
    "On Dec-18 the strikes resumed.",
    "Each drone carries a 50 kg warhead.",
    "Ці дрони летять повільно.",
  ])("stays with the named system: %s", (s) => {
    expect(introduces(s)).toBe(false);
  });
});

describe("identity across a subject the post does not name", () => {
  it("does not pass a figure after an unnamed new subject", () => {
    for (const text of [
      // The reviewer's first counterexample: "A new missile" is not a shift word.
      "Shahed-136 launches rose again. A new missile was shown. Its range is about 2,000 km.",
      "Shahed-136 launches rose again. A new missile was shown. The range is about 2,000 km.",
      "Shahed-136 launches rose again. Air defence also shot down three missiles. The range is about 2,000 km.",
      "Shahed-136 launches rose again. Russia also showed a jet-powered version. The range is about 2,000 km.",
      // The sentence that names the system also brings in the other subject.
      "Shahed-136 launches rose again, and a new missile was shown. Its range is about 2,000 km.",
      // The figure's own sentence is about the other subject.
      "Shahed-136 launches rose again. A new missile has a range of about 2,000 km.",
      // A system the catalogue does not hold yet, named in the figure's sentence or before it.
      "Shahed-136 launches rose again. The Shahed-238 has a range of about 2,000 km.",
      "Shahed-136 launches rose again. Iran unveiled the Shahed-238 with a 600 kg warhead. Its range is about 2,000 km.",
    ]) {
      const check = verdictOf(text);
      expect(check.verdict, text).toBe("uncertain");
    }
    const ru =
      "Шахед-136 снова атаковал Одессу. Также показали новую ракету. Её дальность — около 2,000 км.";
    expect(verdictOf(ru, rangeRu).verdict).toBe("uncertain");
  });

  it("reads each occurrence of a repeated quote at its own place", () => {
    // The reviewer's second counterexample: the first occurrence follows the name, the second a
    // shift. The second used to be read at the first's place.
    const text = [
      "Shahed-136 launches rose again.",
      "The range is about 2,000 km.",
      "Meanwhile, a new missile was shown.",
      "The range is about 2,000 km.",
    ].join(" ");
    expect(verdictOf(text).verdict).toBe("uncertain");

    const clean = [
      "Shahed-136 launches rose again.",
      "The range is about 2,000 km.",
      "Air raid alerts lasted three hours.",
      "The range is about 2,000 km.",
    ].join(" ");
    expect(verdictOf(clean)).toMatchObject({ verdict: "pass", confidence: 0.5 });
  });

  it("no longer verifies the reviewer's examples", () => {
    const s = {
      key: "range_max",
      label: "range",
      unit: "km",
      semantic: "range.max",
      canonicalUnit: "km",
      discoveredBy: "ai" as const,
      claims: [range],
    };
    const d = { ...shahed, specs: [s] };
    for (const text of [
      "Shahed-136 launches rose again. A new missile was shown. Its range is about 2,000 km.",
      "Shahed-136 launches rose again. The range is about 2,000 km. Meanwhile, a new missile was shown. The range is about 2,000 km.",
    ])
      expect(
        verifyClaim({ drone: d, spec: s, claim: range, text, catalog: [d], at: AT })?.state,
      ).toBe("uncertain");
  });

  it("still passes a post about one system through descriptions of it", () => {
    for (const text of [
      "Shahed-136 launches rose again. The range is about 2,000 km.",
      "The Shahed-136 is an Iranian loitering munition. The drone carries a 50 kg warhead. The range is about 2,000 km.",
      "Shahed-136, an Iranian-designed drone, was launched overnight. The range is about 2,000 km.",
      "Russia launched 40 Shahed-136 drones overnight. Drone attacks hit Odesa. The range is about 2,000 km.",
      "Geran-2, the Russian version of the Shahed-136, is widely used. The range is about 2,000 km.",
    ]) {
      expect(verdictOf(text), text).toMatchObject({ verdict: "pass" });
    }
    const ru =
      "Шахед-136 снова атаковал Одессу. Дрон летит со скоростью 185 км/ч. Дальность — около 2,000 км.";
    expect(verdictOf(ru, rangeRu)).toMatchObject({ verdict: "pass" });
  });

  it("does not follow an 'It ...' chain across an unnamed subject that carries a measurement", () => {
    // "A new missile with a 500 kg warhead" was walkable: it carries a measurement.
    const text = [
      "Shahed-136 launches rose again.",
      "A new missile with a 500 kg warhead was shown.",
      "Its range is about 2,000 km.",
    ].join(" ");
    const claim = point(2_000, "km", { evidence: "Its range is about 2,000 km." });
    const diag = diagnoseIdentity(shahed, claim, text, [shahed], AT);
    expect(diag.check.verdict).toBe("uncertain");
    expect(diag.blockReasons).toEqual(["disqualifying_shift"]);
  });

  it("still follows an 'It ...' chain from a sentence that describes the system", () => {
    const text = "Iran unveiled the Shahed-136 loitering munition. It has a range of 2,500 km.";
    const claim = point(2_500, "km", { evidence: "It has a range of 2,500 km." });
    expect(identityCheck(shahed, claim, text, [shahed], AT)).toMatchObject({
      verdict: "pass",
      confidence: 0.6,
    });
  });

  it("does not let a context anchor vouch across an unnamed subject", () => {
    const claim = point(40, "km", {
      evidence: "The range is about 40 km.",
      contextAnchor: "Shahed-136 Technical Overview",
    });
    const across = [
      "Shahed-136 Technical Overview",
      "A new missile was shown.",
      "The range is about 40 km.",
    ].join("\n");
    expect(identityCheck(shahed, claim, across, [shahed], AT).verdict).toBe("uncertain");
    const neutral = [
      "Shahed-136 Technical Overview",
      "Introductory notes.",
      "The range is about 40 km.",
    ].join("\n");
    expect(identityCheck(shahed, claim, neutral, [shahed], AT).verdict).toBe("pass");
  });
});

describe("a sentence that opens by comparing", () => {
  // The known-answer distractor: "Tyr" is too short to count as another system and the sentence
  // has no class noun, so only the opener says the figure is someone else's. Each case passed the
  // post path before deterministic-26.
  it.each([
    "Shahed-136 launches rose again. For comparison, the Tyr has a range of 2,000 km.",
    "Shahed-136 launches rose again. By comparison, the Bora flies 2,000 km.",
    "Shahed-136 launches rose again. By contrast, the Tyr has a range of 2,000 km.",
    "Shahed-136 launches rose again. Unlike it, the Tyr has a range of 2,000 km.",
    "Shahed-136 launches rose again. As opposed to that, the Tyr has a range of 2,000 km.",
  ])("is not the post's system: %s", (text) => {
    expect(verdictOf(text).verdict).toBe("uncertain");
  });

  it.each([
    "Shahed-136 launches rose again.\n- For comparison, the Tyr has a range of 2,000 km.",
    "Shahed-136 launches rose again.\n— For comparison, the Tyr has a range of 2,000 km.",
    'Shahed-136 launches rose again. "For comparison, the Tyr has a range of 2,000 km."',
    "Shahed-136 launches rose again.\n> For comparison, the Tyr has a range of 2,000 km.",
    "Shahed-136 launches rose again.\n## For comparison, the Tyr has a range of 2,000 km.",
    "Shahed-136 launches rose again.\n[For comparison] the Tyr has a range of 2,000 km.",
  ])(
    "is read after a bullet, a dash, a quote, a blockquote, a heading or a bracket: %s",
    (text) => {
      expect(verdictOf(text).verdict).toBe("uncertain");
    },
  );

  it.each([
    "Шахед-136 снова атаковал Одессу. Для сравнения, Тир имеет дальность 2,000 км.",
    "Шахед-136 снова атаковал Одессу. По сравнению с Тиром, дальность 2,000 км.",
    "Шахед-136 снова атаковал Одессу. В сравнении со Стилетом, дальность 2,000 км.",
    "Шахед-136 снова атаковал Одессу. В отличии от него, Тир летит на 2,000 км.",
    "Шахед-136 снова атаковал Одессу. «Для сравнения, Тир имеет дальность 2,000 км.»",
    "Шахед-136 знову атакував Одесу. Для порівняння, Тир має дальність 2,000 км.",
    "Шахед-136 знову атакував Одесу. Порівняно із Тиром, дальність 2,000 км.",
    "Шахед-136 знову атакував Одесу. У порівнянні з ним, Тир летить на 2,000 км.",
  ])("is not the post's system in Russian or Ukrainian: %s", (text) => {
    expect(verdictOf(text, rangeRu).verdict).toBe("uncertain");
  });

  it.each([
    // Another system's figure inside the contrast, with "it" after the comma: the words after the
    // comma cannot tell these from a sentence about this system, so every contrast is a shift.
    "Shahed-136 launches rose again. Unlike the Tyr with its 2,000 km range, it is slow.",
    "Shahed-136 launches rose again. Compared with the Tyr's 2,000 km range, it flies 40 km.",
    "Shahed-136 launches rose again. Unlike the Tyr, the drone it replaced reaches 2,000 km.",
    // Accepted cost: these are about the post's system and wait for the second reader.
    "Shahed-136 launches rose again. Unlike its predecessor, it has a range of 2,000 km.",
    "Shahed-136 launches rose again. Unlike most decoys it flies 2,000 km.",
  ])("holds every contrast, whoever follows it: %s", (text) => {
    expect(verdictOf(text).verdict).toBe("uncertain");
  });

  it("holds a contrast in Russian with another system's figure inside it", () => {
    const text =
      "Шахед-136 снова атаковал Одессу. В отличие от Тира с дальностью 2,000 км, он медленный.";
    expect(verdictOf(text, rangeRu).verdict).toBe("uncertain");
  });

  it("does not stop a sentence that only mentions a comparison later", () => {
    const text =
      "Shahed-136 launches rose again. The range is about 2,000 km, a figure often used for comparison.";
    expect(verdictOf(text)).toMatchObject({ verdict: "pass", confidence: 0.5 });
  });

  it("leaves a comparison whose own sentence names the system to the direct path (guard)", () => {
    const text = "Launches rose again. For comparison, the Shahed-136 has a range of 2,000 km.";
    expect(verdictOf(text)).toMatchObject({ verdict: "pass", confidence: 0.8 });
  });
});
