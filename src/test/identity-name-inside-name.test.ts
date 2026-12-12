import { describe, expect, it } from "vitest";
import { verifyClaim, VERIFIER_VERSION } from "@/entities/drone/verification";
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

  it("still fails a sentence that names an unrelated system", () => {
    const c = identity("The Lancet has a range of 40 km.", "Viper Shield", ["VIPER", "Lancet"]);
    expect(c.verdict).toBe("fail");
  });

  it("moves the verifier version so the catalogue is re-judged", () => {
    expect(VERIFIER_VERSION).not.toBe("deterministic-19");
  });
});
