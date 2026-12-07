import { describe, expect, it } from "vitest";
import {
  aliasReapplyCheck,
  approveAlias,
  autoApproveAlias,
  autoRevokeAlias,
} from "@/entities/drone/alias-claims";
import { mergeGate, type MergeSupport } from "@/entities/drone/merge-gate";
import { decideOrigin, originFillAllowed, withdrawOriginFill } from "@/entities/drone/origin-audit";
import { autoApproveRelation, autoRevokeRelation } from "@/entities/drone/relation-auto";
import { cooldownMs, isDisputed, reapplyCheck } from "@/entities/drone/reapply";
import { repairDrone } from "@/entities/drone/repair";
import type {
  AliasAutoDecision,
  AliasClaim,
  Drone,
  MergeAutoDecision,
  RelationAutoDecision,
} from "@/entities/drone/types";

const DAY = 86_400_000;
const T0 = Date.parse("2026-12-01T00:00:00Z");
const at = (days: number) => new Date(T0 + days * DAY).toISOString();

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
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

const aliasAuto = (sources: number, when: string): AliasAutoDecision => ({
  at: when,
  reports: sources,
  equivalenceSources: sources,
  rivalSources: 0,
  quotes: [],
});
const candidate = (): AliasClaim => ({
  id: "alias-geran-2",
  alias: "Geran-2",
  status: "candidate",
  firstSeen: "2026-11-01T00:00:00Z",
});
const holder = () => drone("s", "Shahed-136", { aliasClaims: [candidate()] });
const claimOf = (d: Drone) => d.aliasClaims![0]!;
const statusOf = (d: Drone) => claimOf(d).status;

describe("the re-apply rule", () => {
  it("cools down 1 and 2 days, and a third flap makes it disputed with the longest wait", () => {
    const days = [1, 2, 3, 4, 5].map((f) => cooldownMs({ revokedAt: at(0), flaps: f }) / DAY);
    // The brief's table says 4 days for flap 3, but a disputed decision waits the 8-day cool-down.
    expect(days).toEqual([1, 2, 8, 8, 8]);
    expect(isDisputed({ flaps: 2 })).toBe(false);
    expect(isDisputed({ flaps: 3 })).toBe(true);
    expect(isDisputed(undefined)).toBe(false);
  });

  it("lets a decision that was never withdrawn through, and blocks on an analyst's ruling", () => {
    expect(reapplyCheck({}, { evidence: 0, stoodOn: 0, at: T0 }).ok).toBe(true);
    const marker = { revokedAt: at(0), flaps: 1, peakEvidence: 2 };
    expect(reapplyCheck(marker, { evidence: 9, stoodOn: 2, at: T0 + 30 * DAY }).ok).toBe(true);
    expect(
      reapplyCheck(marker, { evidence: 9, stoodOn: 2, at: T0 + 30 * DAY, ruled: true }),
    ).toMatchObject({
      ok: false,
      reason: "an analyst ruled on it",
    });
  });
});

describe("a withdrawn alias", () => {
  it("returns on a third source after the cool-down, counts flaps, and is disputed from the third", () => {
    // Applied on 2 sources, then withdrawn.
    let d = autoApproveAlias(holder(), "alias-geran-2", aliasAuto(2, at(0)), at(0))!;
    expect(statusOf(d)).toBe("verified");
    d = autoRevokeAlias(d, "alias-geran-2", "gone", at(1), 1)!;
    expect(claimOf(d).auto).toMatchObject({ flaps: 1, peakEvidence: 2, revokedAt: at(1) });
    expect(isDisputed(claimOf(d).auto)).toBe(false);

    // Not again on 2 sources, however long it waits.
    expect(autoApproveAlias(d, "alias-geran-2", aliasAuto(2, at(30)), at(30))).toBe(d);
    // Not on 3 before the one day cool-down is over.
    expect(autoApproveAlias(d, "alias-geran-2", aliasAuto(3, at(1.5)), at(1.5))).toBe(d);
    // On 3 after it.
    d = autoApproveAlias(d, "alias-geran-2", aliasAuto(3, at(2)), at(2))!;
    expect(statusOf(d)).toBe("verified");
    expect(claimOf(d).auto).toMatchObject({ flaps: 1, peakEvidence: 3 });
    expect(claimOf(d).auto?.revokedAt).toBeUndefined();

    // Second flap: 2 days, one more than 3.
    d = autoRevokeAlias(d, "alias-geran-2", "gone", at(3))!;
    expect(claimOf(d).auto).toMatchObject({ flaps: 2, peakEvidence: 3 });
    expect(autoApproveAlias(d, "alias-geran-2", aliasAuto(4, at(4)), at(4))).toBe(d);
    d = autoApproveAlias(d, "alias-geran-2", aliasAuto(4, at(5)), at(5))!;
    expect(statusOf(d)).toBe("verified");

    // Third flap: disputed, two more sources than the peak, and 8 days.
    d = autoRevokeAlias(d, "alias-geran-2", "gone", at(6))!;
    expect(claimOf(d).auto).toMatchObject({ flaps: 3, peakEvidence: 4 });
    expect(isDisputed(claimOf(d).auto)).toBe(true);
    expect(autoApproveAlias(d, "alias-geran-2", aliasAuto(5, at(20)), at(20))).toBe(d);
    expect(autoApproveAlias(d, "alias-geran-2", aliasAuto(6, at(13)), at(13))).toBe(d);
    d = autoApproveAlias(d, "alias-geran-2", aliasAuto(6, at(14)), at(14))!;
    expect(statusOf(d)).toBe("verified");
    expect(claimOf(d).auto?.flaps).toBe(3);
  });

  it("never returns over an analyst's verdict", () => {
    let d = autoApproveAlias(holder(), "alias-geran-2", aliasAuto(2, at(0)), at(0))!;
    d = autoRevokeAlias(d, "alias-geran-2", "gone", at(1))!;
    const rejected = {
      ...d,
      aliasClaims: [
        {
          ...claimOf(d),
          status: "rejected" as const,
          review: { verdict: "rejected" as const, by: "analyst" as const, at: at(2) },
        },
      ],
    };
    const claim = claimOf(rejected);
    expect(aliasReapplyCheck(claim, 50, at(60))).toMatchObject({ ok: false });
    expect(autoApproveAlias(rejected, "alias-geran-2", aliasAuto(50, at(60)), at(60))).toBe(
      rejected,
    );
    // An analyst's own approval still works.
    expect(approveAlias(d, "alias-geran-2", at(3))?.aliasClaims?.[0]?.status).toBe("verified");
  });
});

describe("a withdrawn variant relation", () => {
  const relAuto = (sources: number, when: string): RelationAutoDecision => ({
    at: when,
    reports: sources,
    sources,
    conflictSources: 0,
    quotes: [],
  });
  const child = drone("c", "Shahed-136");
  const parent = drone("p", "Shahed");
  const claimOf = (d: Drone) => d.relations![0]!;

  it("returns on more sources after its cool-down and keeps its flaps", () => {
    let d = autoApproveRelation(child, parent, [child, parent], relAuto(2, at(0)), at(0))!;
    d = autoRevokeRelation(d, claimOf(d).id, "gone", at(1), 1)!;
    expect(claimOf(d).auto).toMatchObject({ flaps: 1, peakEvidence: 2 });
    const cat = [d, parent];
    expect(autoApproveRelation(d, parent, cat, relAuto(2, at(30)), at(30))).toBeUndefined();
    expect(autoApproveRelation(d, parent, cat, relAuto(3, at(1.5)), at(1.5))).toBeUndefined();
    const back = autoApproveRelation(d, parent, cat, relAuto(3, at(2)), at(2))!;
    expect(claimOf(back)).toMatchObject({
      status: "verified",
      auto: { flaps: 1, peakEvidence: 3 },
    });
  });

  it("does not return over an analyst's verdict", () => {
    let d = autoApproveRelation(child, parent, [child, parent], relAuto(2, at(0)), at(0))!;
    d = autoRevokeRelation(d, claimOf(d).id, "gone", at(1))!;
    const ruled = {
      ...d,
      relations: [
        {
          ...claimOf(d),
          review: { verdict: "rejected" as const, by: "analyst" as const, at: at(2) },
        },
      ],
    };
    expect(
      autoApproveRelation(ruled, parent, [ruled, parent], relAuto(50, at(60)), at(60)),
    ).toBeUndefined();
  });
});

describe("a withdrawn automatic merge", () => {
  const support = (n: number): MergeSupport => ({
    reports: n,
    equivalenceSources: n,
    rivalSources: 0,
    quotes: [],
  });
  const marker = (over: Partial<MergeAutoDecision>): MergeAutoDecision => ({
    at: at(0),
    into: "a",
    reasons: [],
    evidence: { equivalenceSources: 2, rivalSources: 0, quotes: [] },
    evidenceCount: 2,
    cautions: [],
    revokedAt: at(1),
    flaps: 1,
    peakEvidence: 2,
    ...over,
  });
  const decide = (past: MergeAutoDecision, n: number, days: number, review = false) => {
    const a = drone("a", "Alpha");
    const b = drone("b", "Alpha Two", {
      mergeAuto: past,
      ...(review
        ? {
            mergeReview: {
              verdict: "rejected" as const,
              with: "a",
              at: at(2),
              by: "analyst" as const,
            },
          }
        : {}),
    });
    return mergeGate(a, b, { stored: [a, b], support: support(n), now: T0 + days * DAY });
  };

  it("returns on more evidence after its cool-down, and needs two more once disputed", () => {
    expect(decide(marker({}), 2, 30).pass).toBe(false);
    expect(decide(marker({}), 3, 1.5).pass).toBe(false);
    expect(decide(marker({}), 3, 2).pass).toBe(true);
    const disputed = marker({ flaps: 3, peakEvidence: 4, evidenceCount: 4 });
    expect(decide(disputed, 5, 40).pass).toBe(false);
    expect(decide(disputed, 6, 8).pass).toBe(false);
    expect(decide(disputed, 6, 9).pass).toBe(true);
  });

  it("is blocked for good by an analyst's rejection", () => {
    expect(decide(marker({}), 50, 90, true).pass).toBe(false);
  });
});

describe("a withdrawn origin fill", () => {
  const filled = () => {
    const d = drone("o", "Orlan", {
      origin: "IR",
      originAuto: { at: at(0), previous: "??", origin: "IR", reports: 2, sources: ["a", "b"] },
      originClaims: ["IR", "IR"].map((country, i) => ({
        country,
        source: `s${i}`,
        candidateId: `c${i}`,
        at: at(0),
      })),
    });
    return d;
  };
  const withClaims = (d: Drone, n: number): Drone => ({
    ...d,
    originClaims: Array.from({ length: n }, (_, i) => ({
      country: "IR",
      source: `s${i}`,
      candidateId: `c${i}`,
      at: at(0),
    })),
  });

  it("returns on more reports after its cool-down, with flaps carried", () => {
    const back = withdrawOriginFill(filled(), "x", at(1))!;
    expect(back.originAuto).toMatchObject({ flaps: 1, peakEvidence: 2 });
    const more = withClaims(back, 3);
    expect(repairDrone(withClaims(back, 2), undefined, at(30)).drone.origin).toBe("??");
    expect(repairDrone(more, undefined, at(1.5)).drone.origin).toBe("??");
    const again = repairDrone(more, undefined, at(2)).drone;
    expect(again.origin).toBe("IR");
    expect(again.originAuto).toMatchObject({ flaps: 1, peakEvidence: 3 });
    expect(again.originAuto?.revokedAt).toBeUndefined();
  });

  it("is not refilled over an analyst's decision", () => {
    const back = withClaims(withdrawOriginFill(filled(), "x", at(1))!, 9);
    // decideOrigin drops the marker itself; keep it to prove the ruling alone blocks a refill.
    const ruled = { ...back, originReview: decideOrigin(back, "UA", at(2)).originReview! };
    expect(
      originFillAllowed(
        ruled,
        { kind: "fill", country: "IR", support: 9, total: 9, tally: [] },
        at(90),
      ),
    ).toBe(false);
  });
});
