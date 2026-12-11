import { describe, expect, it } from "vitest";
import { claimGrade } from "@/entities/drone/claim-review";
import { consensus } from "@/entities/drone/consensus";
import { claimStratum, stampReaderVotes, stratumVotes } from "@/entities/drone/reader-vote";
import type { ControlStratum } from "@/entities/drone/verifier-controls";
import type {
  ClaimEntailment,
  ClaimVerification,
  Drone,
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

const reading = (over: Partial<ClaimEntailment> = {}): ClaimEntailment => ({
  verdict: "supported",
  provider: "nvidia",
  model: "reader",
  independence: "checked",
  textHash: "h",
  version: "entailment-6",
  at: "2026-10-01T00:00:00.000Z",
  stratum: { family: "range", language: "en" },
  ...over,
});

const claim = (
  id: string,
  value: number,
  state: VerificationState,
  entailment?: ClaimEntailment,
): SpecClaim => ({
  id,
  value,
  source: `outlet-${id}`,
  date: "2026-01-01T00:00:00.000Z",
  evidence: `range of ${value} km`,
  verification: verification(state),
  ...(entailment ? { entailment } : {}),
});

const spec = (...claims: SpecClaim[]): SpecAttribute => ({
  key: "range_max",
  label: "Range",
  unit: "km",
  discoveredBy: "ai",
  claims,
});

const drone = (s: SpecAttribute): Drone =>
  ({ id: "lancet-3", name: "Lancet-3", specs: [s] }) as Drone;

/** A stratum as the altered-figure controls leave it; the other kinds have no data yet. */
const stratum = (status: ControlStratum["status"], family = "range"): ControlStratum => ({
  family,
  language: "en",
  status,
  asked: 60,
  supported: 0,
  unsupported: 60,
  uncertain: 0,
  falseSupportBound: 0.049,
  wrongSystem: {
    asked: 0,
    supported: 0,
    unsupported: 0,
    uncertain: 0,
    falseSupportBound: 1,
    status: "too_few",
  },
  trueControls: {
    asked: 0,
    supported: 0,
    falseObjections: 0,
    missed: 0,
    falseObjectionBound: 1,
    status: "too_few",
  },
  votes: { support: status === "within", supportWhy: "", objection: false, objectionWhy: "" },
});

describe("the second reader's vote", () => {
  it("confirms an uncertain claim only when it holds a vote and says supported", () => {
    expect(claimGrade(claim("a", 40, "uncertain", reading({ vote: true })))).toBe("confirmed");
    expect(claimGrade(claim("a", 40, "uncertain", reading()))).toBe("unconfirmed");
    expect(
      claimGrade(claim("a", 40, "uncertain", reading({ vote: true, verdict: "not_found" }))),
    ).toBe("unconfirmed");
  });

  it("never lifts a claim the deterministic checks rejected", () => {
    expect(claimGrade(claim("a", 40, "rejected", reading({ vote: true })))).toBe("unchecked");
  });

  it("lets a vouched claim stand beside a verified one in consensus", () => {
    const s = spec(
      claim("a", 40, "verified"),
      claim("b", 40, "uncertain", reading({ vote: true })),
    );
    expect(consensus(s)).toMatchObject({ sources: 2, disputed: false });
  });

  it("earns the vote from the controls in the claim's own family and language", () => {
    expect(stratumVotes([stratum("within")], { family: "range", language: "en" })).toBe(true);
    expect(stratumVotes([stratum("over")], { family: "range", language: "en" })).toBe(false);
    expect(stratumVotes([stratum("too_few")], { family: "range", language: "en" })).toBe(false);
    expect(stratumVotes([stratum("within", "speed")], { family: "range", language: "en" })).toBe(
      false,
    );
  });

  it("stamps the vote and reports the claim whose grade it moved", () => {
    const d = drone(spec(claim("a", 40, "uncertain", reading())));
    const { drone: next, changes } = stampReaderVotes(d, [stratum("within")], true);
    expect(next.specs[0]!.claims[0]!.entailment!.vote).toBe(true);
    expect(changes).toMatchObject([
      { action: "applied", claimId: "a", stratum: { family: "range", language: "en" } },
    ]);
    // A second run changes nothing, so nothing is written twice.
    const again = stampReaderVotes(next, [stratum("within")], true);
    expect(again.drone).toBe(next);
    expect(again.changes).toEqual([]);
  });

  it("takes the vote back when the stratum drifts over budget or the switch is off", () => {
    const d = drone(spec(claim("a", 40, "uncertain", reading({ vote: true }))));
    for (const [strata, enabled] of [
      [[stratum("over")], true],
      [[stratum("within")], false],
    ] as const) {
      const { drone: next, changes } = stampReaderVotes(d, strata, enabled);
      expect(next.specs[0]!.claims[0]!.entailment!.vote).toBe(false);
      expect(changes).toMatchObject([{ action: "unapplied", claimId: "a" }]);
    }
  });

  it("gives no vote to a reader that may have extracted the claim itself", () => {
    const d = drone(spec(claim("a", 40, "uncertain", reading({ independence: "unknown" }))));
    const { drone: next, changes } = stampReaderVotes(d, [stratum("within")], true);
    expect(next).toBe(d);
    expect(changes).toEqual([]);
  });

  it("stamps a verified claim's flag without reporting it, since its grade does not move", () => {
    const d = drone(spec(claim("a", 40, "verified", reading())));
    const { drone: next, changes } = stampReaderVotes(d, [stratum("within")], true);
    expect(next.specs[0]!.claims[0]!.entailment!.vote).toBe(true);
    expect(changes).toEqual([]);
  });

  it("places a reading without a recorded stratum by the claim's quote", () => {
    const s = spec(claim("a", 40, "uncertain"));
    expect(claimStratum(s, s.claims[0]!)).toEqual({ family: "range", language: "en" });
    const { stratum: _, ...unplaced } = reading();
    const d = drone(spec(claim("a", 40, "uncertain", unplaced)));
    expect(stampReaderVotes(d, [stratum("within")], true).changes).toHaveLength(1);
  });
});
