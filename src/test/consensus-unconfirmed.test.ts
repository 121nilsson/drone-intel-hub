import { describe, expect, it } from "vitest";
import { claimCounts, claimGrade } from "@/entities/drone/claim-review";
import { consensus } from "@/entities/drone/consensus";
import type {
  ClaimVerification,
  SpecAttribute,
  SpecClaim,
  VerificationState,
} from "@/entities/drone/types";

const verification = (state: VerificationState): ClaimVerification => ({
  state,
  checks: [],
  confidence: 0.8,
  coverage: 1,
  independentSources: 1,
  verifierVersion: "test",
  at: "2026-10-01T00:00:00.000Z",
});

type Entry = [value: number, source: string, state?: VerificationState];

const spec = (...entries: Entry[]): SpecAttribute => ({
  key: "range_max",
  label: "Range",
  unit: "km",
  discoveredBy: "ai",
  claims: entries.map(([value, source, state], i): SpecClaim => ({
    value,
    source,
    date: `2026-01-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`,
    evidence: `${value} km`,
    ...(state ? { verification: verification(state) } : {}),
  })),
});

describe("consensus and verification", () => {
  it("leaves a rejected claim out, as an analyst's rejection would", () => {
    const s = spec([40, "a", "verified"], [41, "b", "verified"], [4000, "c", "rejected"]);
    expect(claimCounts(s.claims[2]!)).toBe(false);
    expect(consensus(s)).toMatchObject({ sources: 2, disputed: false });
  });

  it("does not let an uncertain claim add to a confirmed value or its source count", () => {
    const s = spec([40, "a", "verified"], [900, "b", "uncertain"], [41, "c", "uncertain"]);
    const c = consensus(s);
    expect(c).toMatchObject({ display: "40 km", sources: 1, disputed: false });
    expect(c.unconfirmed).toBeUndefined();
    expect(c.unconfirmedClaims).toBe(2);
  });

  it("keeps a spec of only uncertain claims, labelled unconfirmed", () => {
    const c = consensus(spec([40, "a", "uncertain"], [41, "b", "uncertain"]));
    expect(c).toMatchObject({ display: "41 km", sources: 2, unconfirmed: true });
    expect(c.unconfirmedClaims).toBeUndefined();
  });

  it("treats a claim nobody has checked as before: counted, never confirmed", () => {
    const c = consensus(spec([40, "a"], [41, "b"]));
    expect(c).toMatchObject({ sources: 2 });
    expect(c.unconfirmed).toBeUndefined();
    expect(claimGrade(spec([40, "a"]).claims[0]!)).toBe("unchecked");
  });

  it("does not call a spec unconfirmed while an unchecked claim stands beside the uncertain", () => {
    const c = consensus(spec([40, "a"], [41, "b", "uncertain"]));
    expect(c.sources).toBe(2);
    expect(c.unconfirmed).toBeUndefined();
  });

  it("lets an analyst's confirmation outrank an uncertain verdict, and a rejection a verified one", () => {
    const s = spec([40, "a", "uncertain"], [41, "b", "verified"], [42, "c", "verified"]);
    s.claims[0] = { ...s.claims[0]!, review: { verdict: "confirmed", at: "", by: "analyst" } };
    s.claims[2] = {
      ...s.claims[2]!,
      review: { verdict: "rejected", issue: "value", at: "", by: "analyst" },
    };
    expect(claimGrade(s.claims[0]!)).toBe("confirmed");
    expect(claimCounts(s.claims[2]!)).toBe(false);
    expect(consensus(s).sources).toBe(2);
  });

  it("keeps the claims on the record: nothing is rewritten, only not counted", () => {
    const s = spec([40, "a", "verified"], [4000, "b", "rejected"]);
    const before = structuredClone(s);
    consensus(s);
    expect(s).toEqual(before);
  });
});
