import { describe, expect, it } from "vitest";
import { verifyClaim, verifyDrone, verifyNewClaims } from "@/entities/drone/verification";
import { claimCounts, claimGrade, fromImage, imageVouches } from "@/entities/drone/claim-review";
import { imageTextOf, postText } from "@/entities/dispatch/post-text";
import type {
  ClaimEntailment,
  ClaimVerification,
  Drone,
  SpecAttribute,
  SpecClaim,
  VerificationKind,
} from "@/entities/drone/types";

const AT = "2026-12-11T12:00:00.000Z";
const QUOTE = "a range of 2,000 km";
const OWN = "The Shahed-136 is a loitering munition seen over the front.";
const imageOf = (quote: string) =>
  imageTextOf({
    imageText: [{ asset: "a".repeat(64), text: `Shahed-136 has ${quote}.`, model: "v", at: AT }],
  });
const IMAGE = imageOf(QUOTE);

const claim = (over: Partial<SpecClaim> = {}): SpecClaim => ({
  id: "c1",
  value: 2_000,
  source: "Outlet",
  sourceId: "p1",
  date: "2026-10-01T00:00:00.000Z",
  evidence: QUOTE,
  normalized: { raw: "2,000 km", canonicalValue: 2_000, canonicalUnit: "km", confidence: 1 },
  ...over,
});
const spec = (c: SpecClaim, unit = "km"): SpecAttribute => ({
  key: "range_max",
  label: "range_max",
  unit,
  semantic: unit === "km" ? "range.max" : "endurance",
  canonicalUnit: unit,
  discoveredBy: "ai",
  claims: [c],
});
const drone = (s: SpecAttribute): Drone =>
  ({
    id: "shahed",
    name: "Shahed-136",
    aliases: [],
    domain: "Air",
    origin: "RU",
    operators: [],
    propulsion: "Unknown",
    summary: "",
    specs: [s],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: "",
    updatedAt: "",
  }) as Drone;

const verify = (c: SpecClaim, text: string | undefined, imageText?: string, unit?: string) => {
  const s = spec(c, unit);
  const v = verifyClaim({ drone: drone(s), spec: s, claim: c, text, imageText, at: AT });
  if (!v) throw new Error("expected a verdict");
  return v;
};
const kind = (v: ClaimVerification, k: VerificationKind) => v.checks.find((c) => c.kind === k);

describe("a quote in the post's own words", () => {
  it("verifies exactly as without image text, with no image_text check", () => {
    const text = `${OWN} It has ${QUOTE}.`;
    const without = verify(claim(), text);
    const withImages = verify(claim(), text, IMAGE);
    expect(withImages).toEqual(without);
    expect(kind(withImages, "image_text")).toBeUndefined();
    expect(withImages.state).toBe("verified");
  });
});

describe("a quote only an image carries", () => {
  it("is uncertain with an image_text check, never verified", () => {
    const v = verify(claim(), OWN, IMAGE);
    expect(v.state).toBe("uncertain");
    expect(kind(v, "image_text")).toMatchObject({ applicable: true, verdict: "uncertain" });
    expect(kind(v, "evidence_span")?.verdict).toBe("pass");
  });

  it("works for a post with no text at all", () => {
    const v = verify(claim(), undefined, IMAGE);
    expect(v.state).toBe("uncertain");
    expect(kind(v, "image_text")).toBeDefined();
  });

  it("is as before when the quote is nowhere", () => {
    const other = claim({ evidence: "a range of 9,999 km" });
    expect(verify(other, OWN, IMAGE)).toEqual(verify(other, OWN));
    expect(verify(other, OWN, IMAGE).state).toBe("rejected");
  });

  it("is still rejected when its unit or bounds fail", () => {
    const wrongUnit = verify(claim(), OWN, IMAGE, "min");
    expect(kind(wrongUnit, "unit_dimension")?.verdict).toBe("fail");
    expect(wrongUnit.state).toBe("rejected");
    const absurd = claim({
      value: 40_000,
      evidence: "a range of 40,000 km",
      normalized: { raw: "40 000 km", canonicalValue: 40_000, canonicalUnit: "km", confidence: 1 },
    });
    const v = verify(absurd, OWN, imageOf("a range of 40,000 km"));
    expect(kind(v, "bounds")?.verdict).toBe("fail");
    expect(v.state).toBe("rejected");
  });

  it("reaches the verifier through verifyDrone and verifyNewClaims, and not without the image text", () => {
    const c = claim({ id: "new" });
    const d = drone(spec(c));
    const viaNew = verifyNewClaims(d, new Set(), OWN, [d], AT, IMAGE);
    expect(viaNew.specs[0]!.claims[0]!.verification?.state).toBe("uncertain");
    const viaDrone = verifyDrone(
      d,
      () => OWN,
      [d],
      AT,
      () => true,
      () => IMAGE,
    );
    expect(viaDrone.specs[0]!.claims[0]!.verification).toEqual(
      viaNew.specs[0]!.claims[0]!.verification,
    );
    const blind = verifyNewClaims(d, new Set(), OWN, [d], AT);
    expect(blind.specs[0]!.claims[0]!.verification?.state).toBe("rejected");
  });

  it("finds the quote in the same joined text postText gives the extractor", () => {
    const d = {
      text: OWN,
      imageText: [{ asset: "a".repeat(64), text: `has ${QUOTE}`, model: "v", at: AT }],
    };
    expect(postText(d)).toBe(`${OWN}\n\n${imageTextOf(d)}`);
  });
});

describe("the grade of a claim read in an image", () => {
  const vote = { script: "latin" as const, provider: "p", model: "m", at: AT };
  const entailed = (over: Partial<ClaimEntailment> = {}): ClaimEntailment => ({
    verdict: "supported",
    provider: "other",
    model: "reader",
    independence: "checked",
    textHash: "h",
    version: "entailment-6",
    at: AT,
    vote: true,
    ...over,
  });
  const imageClaim = (over: Partial<SpecClaim> = {}) => {
    const c = claim(over);
    return { ...c, verification: verify(c, OWN, IMAGE) } as SpecClaim;
  };

  it("is unconfirmed, and counts", () => {
    const c = imageClaim();
    expect(fromImage(c)).toBe(true);
    expect(claimGrade(c)).toBe("unconfirmed");
    expect(claimCounts(c)).toBe(true);
  });

  it("is confirmed by the image reader's vote when image_text is the only uncertain check", () => {
    const c = imageClaim({ imageVote: vote });
    const uncertain = c.verification!.checks.filter(
      (k) => k.applicable && k.verdict === "uncertain",
    );
    expect(uncertain.map((k) => k.kind)).toEqual(["image_text"]);
    expect(imageVouches(c)).toBe(true);
    expect(claimGrade(c)).toBe("confirmed");
  });

  it("stays unconfirmed with the vote when another check is also uncertain", () => {
    const c = imageClaim({ imageVote: vote });
    const checks = c.verification!.checks.map((k) =>
      k.kind === "target" ? { ...k, applicable: true, verdict: "uncertain" as const } : k,
    );
    const doubtful = { ...c, verification: { ...c.verification!, checks } };
    expect(imageVouches(doubtful)).toBe(false);
    expect(claimGrade(doubtful)).toBe("unconfirmed");
  });

  it("is not confirmed by the second reader, even with a vote (adversarial)", () => {
    const c = imageClaim({ entailment: entailed() });
    expect(c.entailment?.vote).toBe(true);
    expect(claimGrade(c)).toBe("unconfirmed");
    // The same reading does confirm a claim that carries no image_text check.
    const plain = claim({ entailment: entailed() });
    const plainUncertain = {
      ...plain,
      verification: { ...verify(plain, undefined), state: "uncertain" as const },
    } as SpecClaim;
    expect(claimGrade(plainUncertain)).toBe("confirmed");
  });

  it("is outranked by an analyst, both ways", () => {
    const rejected = imageClaim({
      imageVote: vote,
      review: { verdict: "rejected", at: AT, by: "analyst" },
    });
    expect(claimCounts(rejected)).toBe(false);
    expect(imageVouches(rejected)).toBe(false);
    const confirmed = imageClaim({ review: { verdict: "confirmed", at: AT, by: "analyst" } });
    expect(claimGrade(confirmed)).toBe("confirmed");
  });
});

describe("who read the image", () => {
  it("is recorded on the image_text check, so a vote can only be that reader's", () => {
    const v = verify(claim(), OWN, IMAGE);
    expect(kind(v, "image_text")?.reader).toBe("v");
    const withProvider = imageTextOf({
      imageText: [
        {
          asset: "a".repeat(64),
          text: `Shahed-136 has ${QUOTE}.`,
          provider: "nvidia",
          model: "org/vl-2",
          at: AT,
        },
      ],
    });
    expect(kind(verify(claim(), OWN, withProvider), "image_text")?.reader).toBe("nvidia/org/vl-2");
  });

  it("is a different verdict when another model read the same text", () => {
    const s = spec(claim());
    const first = verifyDrone(
      drone(s),
      () => OWN,
      [],
      AT,
      undefined,
      () => IMAGE,
    );
    const other = imageTextOf({
      imageText: [{ asset: "a".repeat(64), text: `Shahed-136 has ${QUOTE}.`, model: "w", at: AT }],
    });
    const again = verifyDrone(
      first,
      () => OWN,
      [],
      AT,
      undefined,
      () => other,
    );
    expect(again).not.toBe(first);
    expect(
      again.specs[0]!.claims[0]!.verification?.checks.find((c) => c.kind === "image_text"),
    ).toMatchObject({ reader: "w" });
  });
});
