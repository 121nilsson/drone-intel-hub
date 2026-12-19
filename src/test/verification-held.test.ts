import { describe, expect, it } from "vitest";
import type {
  ClaimVerification,
  Drone,
  SpecAttribute,
  SpecClaim,
  VerificationCheck,
} from "@/entities/drone/types";
import {
  VERIFIER_VERSION,
  recheckDroneBounds,
  sameVerification,
  verifyDrone,
} from "@/entities/drone/verification";
import { catalogInvariants } from "@/entities/drone/catalog-invariants";
import { conclude } from "@/entities/drone/verification-claim";
import {
  verificationByPromptVersion,
  verificationCoverage,
} from "@/entities/drone/verification-coverage";
import {
  applyHeldSet,
  applyHeldToClaim,
  carryHeld,
  strayMarkers,
} from "@/entities/drone/verification-held";
import { backfillDrones } from "@/shared/infra/verification/backfill";

const AT = "2026-12-01T00:00:00.000Z";
const POST = "RM-48U flies at 6125 km/h, Mach 5, according to the maker.";

const check = (
  over: Partial<VerificationCheck> & Pick<VerificationCheck, "kind">,
): VerificationCheck => ({
  id: `chk-${over.kind}`,
  verdict: "pass",
  applicable: true,
  confidence: 0.9,
  verifierVersion: VERIFIER_VERSION,
  at: AT,
  ...over,
});
const identity = (over: Partial<VerificationCheck> = {}) =>
  check({
    kind: "identity",
    rule: "identity.post",
    detail: "the only system the post names",
    ...over,
  });

const verdict = (checks: VerificationCheck[]): ClaimVerification => ({
  ...conclude(checks),
  checks,
  independentSources: 2,
  verifierVersion: VERIFIER_VERSION,
  at: AT,
});

const claim = (v: ClaimVerification | undefined, over: Partial<SpecClaim> = {}): SpecClaim => ({
  id: "c1",
  value: 40,
  source: "Reuters",
  sourceId: "p1",
  date: "2026-11-01",
  evidence: "range of 40 km",
  ...(v ? { verification: v } : {}),
  ...over,
});

const HELD = new Set(["identity.post"]);
const NONE = new Set<string>();

describe("a held pass path on a stored verdict", () => {
  const stored = verdict([
    identity(),
    check({ kind: "unit_dimension", rule: "unit_dimension.match" }),
  ]);

  it("starts verified, and a claim on the held path turns uncertain without losing a check", () => {
    expect(stored.state).toBe("verified");
    const held = applyHeldSet(stored, HELD);
    expect(held.state).toBe("uncertain");
    expect(held.coverage).toBeLessThan(stored.coverage);
    expect(held.decidedBy).toBe("identity.post");
    const id = held.checks.find((c) => c.kind === "identity")!;
    // The check keeps its verdict, confidence, detail and rule: only the marker is new.
    expect(id).toEqual({ ...stored.checks[0], held: true });
    expect(held.checks[1]).toBe(stored.checks[1]);
  });

  it("restores the stored verdict exactly by unmarking, without a post", () => {
    const back = applyHeldSet(applyHeldSet(stored, HELD), NONE);
    expect(back).toStrictEqual(stored);
    expect("held" in back.checks[0]!).toBe(false);
  });

  it("restores exactly a claim another check already held uncertain", () => {
    const other = verdict([
      identity(),
      check({ kind: "bounds", rule: "bounds.no_bounds", verdict: "uncertain", confidence: 0.4 }),
    ]);
    expect(other.state).toBe("uncertain");
    const held = applyHeldSet(other, HELD);
    expect(held.state).toBe("uncertain");
    expect(applyHeldSet(held, NONE)).toStrictEqual(other);
  });

  it("returns the same object when nothing changes", () => {
    expect(applyHeldSet(stored, NONE)).toBe(stored);
    expect(applyHeldSet(stored, new Set(["identity.direct"]))).toBe(stored);
    const held = applyHeldSet(stored, HELD);
    expect(applyHeldSet(held, HELD)).toBe(held);
  });

  it("takes off a marker whose rule is no longer in the set, and moves none to another path", () => {
    const held = applyHeldSet(stored, HELD);
    expect(applyHeldSet(held, new Set(["identity.direct"]))).toStrictEqual(stored);
  });

  it("never marks a check that does not pass, or a verdict without rules", () => {
    const uncertain = verdict([identity({ verdict: "uncertain", confidence: 0.3 })]);
    expect(applyHeldSet(uncertain, HELD)).toBe(uncertain);
    const failed = verdict([identity({ verdict: "fail", confidence: 0 })]);
    expect(applyHeldSet(failed, HELD)).toBe(failed);
    const { rule: _rule, ...withoutRule } = identity();
    const old = verdict([withoutRule]);
    expect(applyHeldSet(old, HELD)).toBe(old);
    const notApplicable = verdict([identity({ applicable: false })]);
    expect(applyHeldSet(notApplicable, HELD)).toBe(notApplicable);
  });

  it("leaves an analyst's claim and a claim without a verdict alone", () => {
    const mine = claim(stored, { source: "Analyst" });
    expect(applyHeldToClaim(mine, HELD)).toBe(mine);
    const engine = claim(stored, { extractionEngine: "analyst" } as Partial<SpecClaim>);
    expect(applyHeldToClaim(engine, HELD)).toBe(engine);
    const none = claim(undefined);
    expect(applyHeldToClaim(none, HELD)).toBe(none);
    const machine = claim(stored);
    const marked = applyHeldToClaim(machine, HELD);
    expect(marked).not.toBe(machine);
    expect(marked.verification?.state).toBe("uncertain");
    expect(applyHeldToClaim(marked, NONE).verification).toStrictEqual(stored);
  });

  it("is a different verdict to sameVerification, so a write happens for it", () => {
    const held = applyHeldSet(stored, HELD);
    expect(sameVerification(stored, held)).toBe(false);
    expect(sameVerification(held, applyHeldSet(stored, HELD))).toBe(true);
    expect(sameVerification(stored, applyHeldSet(held, NONE))).toBe(true);
  });

  it("keeps the marker of a held claim through a fresh verdict when no set is given", () => {
    const held = applyHeldSet(stored, HELD);
    // The browser has no ledger: a version bump there must not strip what it cannot know about.
    const carried = carryHeld(held, stored);
    expect(carried.checks.find((c) => c.kind === "identity")?.held).toBe(true);
    expect(carried.state).toBe("uncertain");
    // A fresh verdict that passes by another rule does not inherit it.
    const other = verdict([identity({ rule: "identity.direct" })]);
    expect(carryHeld(held, other)).toBe(other);
    expect(carryHeld(stored, stored)).toBe(stored);
  });

  it("finds markers the held set does not allow", () => {
    const drone = (id: string, v: ClaimVerification): Drone =>
      ({
        id,
        name: id,
        specs: [{ key: "range", label: "Range", claims: [claim(v)] }],
      }) as unknown as Drone;
    const held = applyHeldSet(stored, HELD);
    const drones = [drone("a", held), drone("b", stored)];
    expect(strayMarkers(drones, HELD)).toEqual([]);
    expect(strayMarkers(drones, NONE)).toEqual([
      { droneId: "a", claimId: "c1", rule: "identity.post" },
    ]);
  });
});

describe("a held path through the bounds recheck", () => {
  const spec = (claims: SpecClaim[]): SpecAttribute =>
    ({
      key: "speed_max",
      label: "speed.max",
      unit: "km/h",
      semantic: "speed.max",
      canonicalUnit: "km/h",
      discoveredBy: "ai",
      claims,
    }) as SpecAttribute;
  const fast: SpecClaim = {
    id: "c-fast",
    value: 6125,
    source: "Outlet",
    sourceId: "p1",
    date: "2026-10-01T00:00:00.000Z",
    evidence: "flies at 6125 km/h, Mach 5",
    normalized: { raw: "6125 km/h", canonicalValue: 6125, canonicalUnit: "km/h", confidence: 1 },
  };
  const entry = (s: SpecAttribute, over: Partial<Drone> = {}): Drone =>
    ({
      id: "rm-48u",
      name: "RM-48U",
      aliases: [],
      domain: "Land",
      origin: "RU",
      operators: [],
      propulsion: "Solid fuel",
      summary: "",
      specs: [s],
      rf: [],
      components: [],
      evolution: [],
      counterpartIds: [],
      createdAt: "",
      updatedAt: "",
      ...over,
    }) as Drone;

  it("keeps the marker and gives the same verdict as an unmarked claim once it is off", () => {
    const verified = verifyDrone(entry(spec([fast])), () => POST, [], AT);
    const rule = verified.specs[0]!.claims[0]!.verification!.checks.find(
      (c) => c.kind === "identity",
    )!.rule!;
    // Mark whichever path passed it, as the hourly run would.
    const marked = verifyDrone(
      verified,
      () => POST,
      [],
      AT,
      () => false,
      undefined,
      new Set([rule]),
    );
    const markedCheck = marked.specs[0]!.claims[0]!.verification!.checks.find(
      (c) => c.kind === "identity",
    )!;
    expect(markedCheck.held).toBe(true);

    const profile = { flightProfile: "ballistic" as const };
    const plain = recheckDroneBounds({ ...verified, ...profile }, AT).specs[0]!.claims[0]!
      .verification!;
    const held = recheckDroneBounds({ ...marked, ...profile }, AT).specs[0]!.claims[0]!
      .verification!;
    expect(held.checks.find((c) => c.kind === "identity")?.held).toBe(true);
    expect(held.state).not.toBe("verified");
    expect(applyHeldSet(held, NONE)).toStrictEqual(plain);
  });
});

describe("the hourly pass over stored claims (backfillDrones)", () => {
  const spec = (claims: SpecClaim[]): SpecAttribute =>
    ({
      key: "range",
      label: "Range",
      unit: "km",
      semantic: "range.max",
      canonicalUnit: "km",
      discoveredBy: "ai",
      claims,
    }) as SpecAttribute;
  const entry = (claims: SpecClaim[]): Drone =>
    ({
      id: "d1",
      name: "Lancet-3",
      aliases: [],
      specs: [spec(claims)],
    }) as unknown as Drone;
  const text = "The Lancet-3 has a range of 40 km according to the maker.";
  const raw: SpecClaim = {
    id: "c1",
    value: 40,
    raw: "40 km",
    source: "Reuters",
    sourceId: "p1",
    date: "2026-11-01",
    evidence: "range of 40 km",
  };
  const textFor = () => text;
  const run = (d: Drone, held?: ReadonlySet<string>, catalog: Drone[] = [d]) =>
    backfillDrones(
      [d],
      textFor,
      catalog,
      AT,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      held,
    );

  const settled = run(entry([raw])).drones[0]!;
  const settledClaim = settled.specs[0]!.claims[0]!;
  const rule = settledClaim.verification!.checks.find((c) => c.kind === "identity")!.rule!;

  it("settles on a current verdict, to start from", () => {
    expect(settledClaim.verification?.verifierVersion).toBe(VERIFIER_VERSION);
    expect(rule).toMatch(/^identity\./);
  });

  it("marks a current claim on a held path and writes the entry once", () => {
    const r = run(settled, new Set([rule]));
    expect(r.changed).toHaveLength(1);
    const claimNow = r.drones[0]!.specs[0]!.claims[0]!;
    expect(claimNow.verification?.checks.find((c) => c.kind === "identity")?.held).toBe(true);
    expect(claimNow.verification?.state).not.toBe("verified");
    // Run again with the same set: nothing to do.
    const again = run(r.drones[0]!, new Set([rule]));
    expect(again.changed).toEqual([]);
    expect(again.drones[0]).toBe(r.drones[0]);
  });

  it("takes the marker off when the path is released, restoring the stored verdict", () => {
    const marked = run(settled, new Set([rule])).drones[0]!;
    const released = run(marked, NONE);
    expect(released.changed).toHaveLength(1);
    expect(released.drones[0]!.specs[0]!.claims[0]!.verification).toStrictEqual(
      settledClaim.verification,
    );
  });

  it("does nothing when no held set is given, and leaves a marker in place", () => {
    expect(run(settled).changed).toEqual([]);
    const marked = run(settled, new Set([rule])).drones[0]!;
    const untouched = run(marked);
    expect(untouched.changed).toEqual([]);
    expect(untouched.drones[0]).toBe(marked);
  });

  it("writes an outdated claim once, with its fresh verdict and the marker together", () => {
    const old = {
      ...raw,
      verification: { ...settledClaim.verification!, verifierVersion: "deterministic-1" },
    } as SpecClaim;
    const r = run(entry([old]), new Set([rule]));
    expect(r.changed).toHaveLength(1);
    const v = r.drones[0]!.specs[0]!.claims[0]!.verification!;
    expect(v.verifierVersion).toBe(VERIFIER_VERSION);
    expect(v.checks.find((c) => c.kind === "identity")?.held).toBe(true);
    // Without a held set a fresh verdict carries a marker the stored one had.
    const stale = {
      ...raw,
      verification: {
        ...applyHeldSet(settledClaim.verification!, new Set([rule])),
        verifierVersion: "deterministic-1",
      },
    } as SpecClaim;
    const carried = run(entry([stale])).drones[0]!.specs[0]!.claims[0]!.verification!;
    expect(carried.checks.find((c) => c.kind === "identity")?.held).toBe(true);
  });

  it("never touches an analyst's claim", () => {
    const mine = { ...settledClaim, source: "Analyst" } as SpecClaim;
    const r = run(entry([mine]), new Set([rule]));
    expect(r.changed).toEqual([]);
  });
});

describe("the nightly invariant on stray held markers", () => {
  const stored = verdict([
    identity(),
    check({ kind: "unit_dimension", rule: "unit_dimension.match" }),
  ]);
  const marked = applyHeldSet(stored, HELD);
  const entry = (id: string, v: ClaimVerification): Drone =>
    ({
      id,
      name: `Entry ${id}`,
      aliases: [],
      specs: [{ key: "range", label: "Range", claims: [claim(v)] }],
    }) as unknown as Drone;

  it("reports an entry whose claims carry a marker no held path allows, and nothing otherwise", () => {
    const drones = [entry("a", marked), entry("b", stored)];
    const found = (held?: ReadonlySet<string>) =>
      catalogInvariants(drones, drones, held ? { held } : {}).filter(
        (v) => v.invariant === "held_marker_stray",
      );
    expect(found(HELD)).toEqual([]);
    const stray = found(NONE);
    expect(stray).toHaveLength(1);
    expect(stray[0]).toMatchObject({ targets: ["a"] });
    // No owner: no identity loop made it, so it is reported and the hourly run is what fixes it.
    expect(stray[0]!.owner).toBeUndefined();
    // Without a held set (a caller that cannot read the ledger) the check is skipped.
    expect(found()).toEqual([]);
  });
});

describe("a prompt version is scored by what the claims were before any hold", () => {
  it("counts a claim on a held path as verified for its prompt, and as uncertain for coverage", () => {
    const stored = verdict([
      identity(),
      check({ kind: "unit_dimension", rule: "unit_dimension.match" }),
    ]);
    const held = applyHeldSet(stored, HELD);
    expect(held.state).toBe("uncertain");
    const drone = {
      id: "d1",
      name: "D1",
      aliases: [],
      specs: [
        {
          key: "range",
          label: "Range",
          claims: [
            claim(held, { id: "a", lineage: { promptVersion: "v9" } } as Partial<SpecClaim>),
            claim(stored, { id: "b", lineage: { promptVersion: "v9" } } as Partial<SpecClaim>),
          ],
        },
      ],
    } as unknown as Drone;
    expect(verificationByPromptVersion([drone])).toEqual([
      { promptVersion: "v9", verified: 2, uncertain: 0, rejected: 0, unverified: 0, total: 2 },
    ]);
    // What an analyst may trust still sees the hold.
    expect(verificationCoverage([drone])).toMatchObject({ verified: 1, uncertain: 1 });
  });
});
