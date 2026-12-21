import { describe, expect, it } from "vitest";
import { mergeSpecs } from "@/entities/drone/spec-engine";
import type {
  ClaimVerification,
  Drone,
  ExtractedSpec,
  SpecAttribute,
  SpecClaim,
  VerificationKind,
} from "@/entities/drone/types";
import { verifyClaim, VERIFIER_VERSION } from "@/entities/drone/verification";
import { evidencePassagesWithContext } from "@/entities/drone/verification-evidence";
import { diagnoseIdentity, identityCheck } from "@/entities/drone/verification-identity";
import { ExtractedSpecSchema } from "@/shared/contracts/extraction.schema";

const AT = "2026-12-14T12:00:00.000Z";

const point = (value: number, unit: string, over: Partial<SpecClaim> = {}): SpecClaim => ({
  id: crypto.randomUUID(),
  value,
  source: "Militarnyi",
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

const spec = (
  semantic: string,
  unit: string,
  claims: SpecClaim[],
  key = semantic.replace(".", "_"),
): SpecAttribute => ({
  key,
  label: key,
  unit,
  semantic,
  canonicalUnit: unit,
  discoveredBy: "ai",
  claims,
});

const drone = (
  id: string,
  name: string,
  specs: SpecAttribute[] = [],
  aliases: string[] = [],
): Drone => ({
  id,
  name,
  aliases,
  domain: "Air",
  origin: "UA",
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
});

const identity = (v: ClaimVerification | undefined) =>
  v?.checks.find((c) => c.kind === ("identity" as VerificationKind));

describe("anaphora and multi-sentence identity resolution", () => {
  it("resolves 3-sentence chained pronouns back to the system", () => {
    const quote = "It has an operational range of 2,500 km.";
    const claim = point(2_500, "km", { evidence: quote });
    const s = spec("range.max", "km", [claim]);
    const shahed = drone("shahed", "Shahed-136", [s]);
    const text = [
      "Iran unveiled the Shahed-136 loitering munition.",
      "It features a delta-wing airframe.",
      quote,
    ].join(" ");

    const v = verifyClaim({ drone: shahed, spec: s, claim, text, catalog: [shahed], at: AT });
    expect(identity(v)).toMatchObject({ verdict: "pass", applicable: true, confidence: 0.6 });
    expect(identity(v)?.detail).toContain("2 steps prior");
    expect(v?.state).toBe("verified");
  });

  it("resolves 4-sentence chains through descriptive attribute intermediates", () => {
    const quote = "Operational range reaches 1,000 km.";
    const claim = point(1_000, "km", { evidence: quote });
    const s = spec("range.max", "km", [claim]);
    const shahed = drone("shahed", "Shahed-136", [s]);
    const text = [
      "The Shahed-136 is an Iranian loitering munition.",
      "It uses a pusher piston engine.",
      "Equipped with a 50 kg warhead.",
      quote,
    ].join(" ");

    const v = verifyClaim({ drone: shahed, spec: s, claim, text, catalog: [shahed], at: AT });
    expect(identity(v)).toMatchObject({ verdict: "pass", applicable: true });
    expect(identity(v)?.detail).toContain("3 steps prior");
    expect(v?.state).toBe("verified");
  });

  it("resolves bulleted specifications under a system header", () => {
    const quote = "- Range: 45 km";
    const claim = point(45, "km", { evidence: quote });
    const s = spec("range.max", "km", [claim]);
    const punisher = drone("punisher", "Punisher", [s]);
    const text = [
      "Technical Specifications - Punisher UAV",
      "- Wingspan: 2.25 m",
      "- Weight: 7.5 kg",
      "- Endurance: 2 hours",
      "- Range: 45 km",
    ].join("\n");

    const contexts = evidencePassagesWithContext(text, quote);
    expect(contexts[0]?.precedingSentences).toEqual([
      "technical specifications - punisher uav",
      "- wingspan: 2.25 m",
      "- weight: 7.5 kg",
      "- endurance: 2 hours",
    ]);

    const v = verifyClaim({ drone: punisher, spec: s, claim, text, catalog: [punisher], at: AT });
    expect(identity(v)).toMatchObject({ verdict: "pass", applicable: true });
    expect(identity(v)?.detail).toContain("4 steps prior");
    expect(v?.state).toBe("verified");
  });

  it("resolves markdown table rows up to 6 lines below a system heading", () => {
    const quote = "40 km";
    const claim = point(40, "km", { evidence: quote });
    const s = spec("range.max", "km", [claim]);
    const lancet = drone("lancet", "Lancet-3", [s]);
    const text = [
      "### Lancet-3 Specifications",
      "| Parameter | Value |",
      "| --- | --- |",
      "| Wingspan | 1.3 m |",
      "| Speed | 110 km/h |",
      "| Warhead | 3 kg |",
      "| Range | 40 km |",
    ].join("\n");

    const v = verifyClaim({ drone: lancet, spec: s, claim, text, catalog: [lancet], at: AT });
    expect(identity(v)).toMatchObject({ verdict: "pass", applicable: true });
    expect(identity(v)?.detail).toContain("6 steps prior");
    expect(v?.state).toBe("verified");
  });

  it("resolves passive and specification phrases with colon or measurement", () => {
    const shahed = drone("shahed", "Shahed-136", []);
    const passiveText =
      "The Shahed-136 entered service in 2022. The drone achieves a ceiling of 4,000 m.";
    const passiveClaim = point(4_000, "m", {
      evidence: "The drone achieves a ceiling of 4,000 m.",
    });
    expect(identityCheck(shahed, passiveClaim, passiveText, [shahed], AT)).toMatchObject({
      verdict: "pass",
    });

    const specText = "Shahed-136 overview.\nMaximum speed: 185 km/h.";
    const specClaim = point(185, "km/h", { evidence: "Maximum speed: 185 km/h." });
    expect(identityCheck(shahed, specClaim, specText, [shahed], AT)).toMatchObject({
      verdict: "pass",
    });
  });

  it("follows English, Ukrainian, and Russian chained pronouns and spec headings", () => {
    const leleka = drone("leleka", "Leleka-100", []);
    const ukText = [
      "Лелека-100 — український розвідувальний БПЛА.",
      "Він оснащений малошумним електродвигуном.",
      "Радіус дії: 45 км.",
    ].join(" ");
    const ukClaim = point(45, "km", { evidence: "Радіус дії: 45 км." });
    expect(identityCheck(leleka, ukClaim, ukText, [leleka], AT)).toMatchObject({
      verdict: "pass",
      confidence: 0.6,
    });

    const orlan = drone("orlan", "Orlan-10", []);
    const ruText = [
      "Орлан-10 используется для разведки.",
      "Он имеет размах крыла 3,1 м.",
      "Дальность полета: 120 км.",
    ].join(" ");
    const ruClaim = point(120, "km", { evidence: "Дальность полета: 120 км." });
    expect(identityCheck(orlan, ruClaim, ruText, [orlan], AT)).toMatchObject({
      verdict: "pass",
      confidence: 0.6,
    });
  });

  it("stays uncertain in multi-system comparative paragraphs", () => {
    const shahed = drone("shahed", "Shahed-136", []);
    const lancet = drone("lancet", "Lancet-3", []);
    const text = [
      "Unlike the Shahed-136, the Lancet-3 uses an X-wing layout.",
      "It features electric propulsion.",
      "It has an operational range of 40 km.",
    ].join(" ");
    const claim = point(40, "km", { evidence: "It has an operational range of 40 km." });

    const check = identityCheck(shahed, claim, text, [shahed, lancet], AT);
    expect(check.verdict).toBe("uncertain");
    expect(check.detail).toContain("Shahed-136 and Lancet-3");
  });

  it("stays uncertain when a comparison table lists two systems in its header", () => {
    const shahed = drone("shahed", "Shahed-136", []);
    const lancet = drone("lancet", "Lancet-3", []);
    const text = [
      "| Spec | Shahed-136 | Lancet-3 |",
      "| --- | --- | --- |",
      "| Range | 2,000 km | 40 km |",
    ].join("\n");
    const claim = point(40, "km", { evidence: "| Range | 2,000 km | 40 km |" });

    const check = identityCheck(lancet, claim, text, [shahed, lancet], AT);
    expect(check.verdict).toBe("uncertain");
    expect(check.detail).toContain("Shahed-136");
  });

  it("stays uncertain when the antecedent names another system", () => {
    const shahed = drone("shahed", "Shahed-136", []);
    const lancet = drone("lancet", "Lancet-3", []);
    const text = [
      "The Lancet-3 is a tactical loitering munition.",
      "It carries a 3 kg warhead.",
      "It has a range of 40 km.",
    ].join(" ");
    const claim = point(40, "km", { evidence: "It has a range of 40 km." });

    const check = identityCheck(shahed, claim, text, [shahed, lancet], AT);
    expect(check.verdict).toBe("uncertain");
    expect(check.detail).toContain("Lancet-3");
  });

  it("does not cross a disqualifying subject-shift sentence to an earlier drone", () => {
    const shahed = drone("shahed", "Shahed-136", []);
    const text = [
      "The Shahed-136 was launched overnight.",
      "Another drone was tested separately.",
      "It has a range of 40 km.",
    ].join(" ");
    const claim = point(40, "km", { evidence: "It has a range of 40 km." });

    const check = identityCheck(shahed, claim, text, [shahed], AT);
    expect(check.verdict).toBe("uncertain");
  });

  it("supports optional contextAnchor from extraction through spec-engine into identityCheck", () => {
    const parsed = ExtractedSpecSchema.parse({
      key: "range_max",
      value: 2_500,
      unit: "km",
      evidence: "The range is about 2,500 km.",
      contextAnchor: "Shahed-136 Technical Overview",
    });
    expect(parsed.contextAnchor).toBe("Shahed-136 Technical Overview");

    const base = drone("shahed", "Shahed-136", []);
    const merged = mergeSpecs(base, [parsed as ExtractedSpec], "Militarnyi", { sourceId: "p1" });
    const claim = merged.specs[0]!.claims[0]!;
    expect(claim.contextAnchor).toBe("Shahed-136 Technical Overview");

    const text = "Shahed-136 Technical Overview\nIntroductory notes.\nThe range is about 2,500 km.";
    const check = identityCheck(merged, claim, text, [merged], AT);
    expect(check).toMatchObject({ verdict: "pass", confidence: 0.75 });
    expect(check.detail).toContain("context anchor");

    // A contextAnchor not present in the post text must not establish identity. Another system
    // named just before the figure keeps the post itself from vouching for it.
    const ungrounded = { ...claim, contextAnchor: "Shahed-136 only in prompt" };
    const lancetNearer =
      "Shahed-136 Technical Overview\nThe Lancet-3 was not shown.\nThe range is about 2,500 km.";
    const lancetEntry = drone("lancet", "Lancet-3", []);
    expect(identityCheck(merged, ungrounded, lancetNearer, [merged, lancetEntry], AT).verdict).toBe(
      "uncertain",
    );

    // A contextAnchor naming a competitor must not pass.
    const lancet = drone("lancet", "Lancet-3", []);
    const competing = { ...claim, contextAnchor: "Lancet-3 Overview" };
    const textWithBoth =
      "Lancet-3 Overview\nShahed-136 Technical Overview\nThe range is about 2,500 km.";
    expect(identityCheck(merged, competing, textWithBoth, [merged, lancet], AT).verdict).toBe(
      "uncertain",
    );
  });

  describe("a context anchor that does not lead to the passage", () => {
    const shahed = drone("shahed", "Shahed-136", []);
    const lancet = drone("lancet", "Lancet-3", []);
    const anchored = point(40, "km", {
      evidence: "The range is about 40 km.",
      contextAnchor: "Shahed-136 Technical Overview",
    });

    it("passes when only neutral sentences stand between them", () => {
      const text = [
        "Shahed-136 Technical Overview",
        "Introductory notes.",
        "The range is about 40 km.",
      ].join("\n");
      expect(identityCheck(shahed, anchored, text, [shahed, lancet], AT)).toMatchObject({
        verdict: "pass",
      });
    });

    it("does not pass across a sentence naming another system", () => {
      const text = [
        "Shahed-136 Technical Overview",
        "The Lancet-3 was shown at the same exhibition.",
        "The range is about 40 km.",
      ].join("\n");
      expect(identityCheck(shahed, anchored, text, [shahed, lancet], AT).verdict).toBe("uncertain");
    });

    it("does not pass when the anchor comes after the figure", () => {
      const text = [
        "Introductory notes.",
        "The range is about 40 km.",
        "Shahed-136 Technical Overview",
      ].join("\n");
      expect(identityCheck(shahed, anchored, text, [shahed], AT).verdict).toBe("uncertain");
    });

    it("does not pass across a subject shift", () => {
      const text = [
        "Shahed-136 Technical Overview",
        "Another drone was tested separately.",
        "The range is about 40 km.",
      ].join("\n");
      expect(identityCheck(shahed, anchored, text, [shahed], AT).verdict).toBe("uncertain");
    });
  });

  it("bumps VERIFIER_VERSION so historical claims are re-verified", () => {
    expect(VERIFIER_VERSION).not.toBe("deterministic-20");
  });

  it("reports antecedent path, resolved system, context, and block reasons via diagnoseIdentity", () => {
    const shahed = drone("shahed", "Shahed-136", []);
    const lancet = drone("lancet", "Lancet-3", []);

    // Pure antecedent resolution
    const chainText =
      "Iran unveiled the Shahed-136 loitering munition. It uses a pusher engine. It has a range of 2,500 km.";
    const chainClaim = point(2_500, "km", { evidence: "It has a range of 2,500 km." });
    const okDiag = diagnoseIdentity(shahed, chainClaim, chainText, [shahed], AT);
    expect(okDiag.check.verdict).toBe("pass");
    expect(okDiag.resolutionPath).toBe("antecedent");
    expect(okDiag.resolvedSystem).toBe("Shahed-136");
    expect(okDiag.steps).toBe(2);
    expect(okDiag.precedingContext).toEqual([
      "iran unveiled the shahed-136 loitering munition.",
      "it uses a pusher engine.",
    ]);
    expect(okDiag.hasContextAnchor).toBe(false);

    // Blocked by competitor
    const compText = "The Lancet-3 is a tactical UAV. It carries 3 kg. It has a range of 40 km.";
    const compClaim = point(40, "km", { evidence: "It has a range of 40 km." });
    expect(
      diagnoseIdentity(shahed, compClaim, compText, [shahed, lancet], AT).blockReasons,
    ).toEqual(["competitor"]);

    // Blocked by distance limit (> 4 prose sentences)
    const longText = [
      "The Shahed-136 is a loitering munition.",
      "It uses a piston engine.",
      "It carries a 50 kg warhead.",
      "It flies at 185 km/h.",
      "It operates at 4,000 m.",
      "It has a range of 2,500 km.",
    ].join(" ");
    // Asked as a price, which the post as a whole never vouches for: the walk alone decides.
    expect(
      diagnoseIdentity(shahed, chainClaim, longText, [shahed, lancet], AT, "cost.unit")
        .blockReasons,
    ).toEqual(["distance_limit"]);

    // Blocked by disqualifying discourse shift
    const shiftText =
      "The Shahed-136 was launched. Another drone was tested separately. It has a range of 40 km.";
    expect(diagnoseIdentity(shahed, compClaim, shiftText, [shahed], AT).blockReasons).toEqual([
      "disqualifying_shift",
    ]);
  });
});
