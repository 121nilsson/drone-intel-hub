import { describe, expect, it } from "vitest";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import { verificationCoverage } from "@/entities/drone/verification-coverage";
import { claimsWithMostEffect, uncertainWaits, waitOf } from "@/features/autonomy/uncertain-claims";

const claim = (over: object = {}): SpecClaim =>
  ({
    value: 40,
    unit: "km",
    source: "Feed",
    sourceId: "feed|1",
    date: "2026-12-01",
    verification: { state: "uncertain", checks: [] },
    ...over,
  }) as unknown as SpecClaim;
const reading = (verdict: string, over: object = {}) => ({
  entailment: { verdict, independence: "checked", at: "2026-12-02", ...over },
});
const system = (id: string, claims: SpecClaim[], key = "range"): Drone =>
  ({ id, name: id, specs: [{ key, label: key, claims }] }) as unknown as Drone;

describe("what an uncertain claim waits for", () => {
  it("names the loop or the source that settles it", () => {
    expect(waitOf(claim())).toBe("to_read");
    expect(waitOf(claim({ sourceId: undefined }))).toBe("no_post");
    expect(waitOf(claim(reading("supported")))).toBe("vote");
    expect(waitOf(claim(reading("contradicted", { span: "a quote" })))).toBe("challenger");
    expect(waitOf(claim(reading("not_found")))).toBe("another_source");
    // The reader's vote cannot confirm it, so it does not wait for one.
    const ordered = claim(reading("supported"));
    ordered.verification!.checks = [
      { kind: "attribute_words", rule: "attribute_words.traded_count", verdict: "uncertain" },
    ].map((k) => ({ ...k, applicable: true }) as never);
    expect(waitOf(ordered)).toBe("not_a_figure");
    expect(waitOf(claim(reading("supported", { independence: "unknown" })))).toBe("another_source");
  });

  it("adds up to the uncertain claims the chain counts", () => {
    const drones = [
      system("a", [claim(), claim(reading("supported")), claim({ sourceId: undefined })]),
      system("b", [claim(reading("not_found")), claim({ verification: undefined })]),
    ];
    const total = uncertainWaits(drones).reduce((n, w) => n + w.n, 0);
    expect(total).toBe(verificationCoverage(drones).uncertain);
    expect(total).toBe(4);
  });
});

describe("the open claims with most effect", () => {
  const verified = claim({ verification: { state: "verified", checks: [] } });

  it("puts a first confirmed headline figure ahead of one more, one claim per system", () => {
    const helped = {
      ...system("has-range", [verified]),
      specs: [
        { key: "range", label: "Range", claims: [verified] },
        { key: "max_speed", label: "Maximum speed", claims: [claim({ unit: "km/h" })] },
      ],
    } as unknown as Drone;
    const rows = claimsWithMostEffect([helped, system("has-none", [claim(), claim()])], 10);
    expect(rows.map((r) => r.droneId)).toEqual(["has-none", "has-range"]);
    expect(rows[0]!.effect).toBe("Its first confirmed headline figure");
  });

  it("leaves out a measure that is confirmed, and keeps to the limit", () => {
    expect(claimsWithMostEffect([system("a", [verified, claim()])], 10)).toEqual([]);
    const many = Array.from({ length: 12 }, (_, i) => system(`s${i}`, [claim()]));
    expect(claimsWithMostEffect(many, 10)).toHaveLength(10);
  });
});
