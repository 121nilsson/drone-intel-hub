import { describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  ACCURACY_FACTOR_MAX,
  ACCURACY_FACTOR_MIN,
  AGGREGATOR_FACTOR,
  MAX_WEIGHT,
  MIN_JUDGED,
  MIN_WEIGHT,
  accuracyFactor,
  evidenceFrom,
  outletRecords,
  outletWeights,
} from "@/entities/source/outlet-record";
import { phoneticKey } from "@/entities/drone/name-key";
import { CORROBORATION_EVIDENCE } from "@/shared/infra/ingest/auto-triage";

const posts = (sourceName: string, stored: number, relevant: number): RawDispatch[] =>
  Array.from(
    { length: stored },
    (_, i) =>
      ({
        id: `${sourceName}-${i}`,
        sourceId: sourceName,
        sourceName,
        externalId: String(i),
        url: "https://example.com",
        text: "t",
        createdAt: "2026-10-11T00:00:00.000Z",
        status: i < relevant ? "processed" : "irrelevant",
      }) as RawDispatch,
  );
const key = (name: string) => phoneticKey(name);

describe("accuracy factor", () => {
  it("is neutral before MIN_JUDGED claims, whatever the bound", () => {
    expect(accuracyFactor(undefined)).toBe(1);
    expect(accuracyFactor({ judged: MIN_JUDGED - 1, lowerBound: 0.1 })).toBe(1);
  });

  it("stays in 0.75..1.15 and rises with the lower bound", () => {
    expect(accuracyFactor({ judged: 50, lowerBound: 0 })).toBe(ACCURACY_FACTOR_MIN);
    expect(accuracyFactor({ judged: 50, lowerBound: 1 })).toBe(ACCURACY_FACTOR_MAX);
    expect(accuracyFactor({ judged: 50, lowerBound: 0.8 })).toBeGreaterThan(
      accuracyFactor({ judged: 50, lowerBound: 0.6 }),
    );
  });
});

describe("outlet weight with accuracy and kind", () => {
  it("multiplies the relevance weight by the accuracy factor", () => {
    const base = outletRecords(posts("Alpha", 20, 10))[0]!;
    const trusted = outletRecords(posts("Alpha", 20, 10), {
      accuracy: new Map([[key("Alpha"), { judged: 40, lowerBound: 0.9 }]]),
    })[0]!;
    expect(trusted.relevanceWeight).toBe(base.weight);
    expect(trusted.weight).toBeCloseTo(base.weight * ACCURACY_FACTOR_MAX, 5);
    const doubted = outletRecords(posts("Alpha", 20, 10), {
      accuracy: new Map([[key("Alpha"), { judged: 40, lowerBound: 0.2 }]]),
    })[0]!;
    expect(doubted.weight).toBeCloseTo(base.weight * ACCURACY_FACTOR_MIN, 5);
  });

  it("takes 0.85 off a re-poster and nothing off other kinds", () => {
    const kinds = new Map([
      [key("Alpha"), "aggregator" as const],
      [key("Bravo"), "media" as const],
    ]);
    const rows = outletRecords([...posts("Alpha", 20, 10), ...posts("Bravo", 20, 10)], { kinds });
    const [alpha, bravo] = [key("Alpha"), key("Bravo")].map((k) => rows.find((r) => r.key === k)!);
    expect(alpha!.weight).toBeCloseTo(bravo!.weight * AGGREGATOR_FACTOR, 5);
  });

  it("stays inside the window at both ends", () => {
    const best = outletRecords(posts("Alpha", 20, 20), {
      accuracy: new Map([[key("Alpha"), { judged: 99, lowerBound: 1 }]]),
    })[0]!;
    expect(best.weight).toBe(MAX_WEIGHT);
    const worst = outletRecords(posts("Rybar", 20, 0), {
      accuracy: new Map([[key("Rybar"), { judged: 99, lowerBound: 0 }]]),
      kinds: new Map([[key("Rybar"), "aggregator" as const]]),
    })[0]!;
    expect(worst.weight).toBe(MIN_WEIGHT);
  });

  it("keeps two noise outlets below the two-outlet evidence bar, even with the best accuracy", () => {
    const accuracy = new Map([
      [key("Noise One"), { judged: 99, lowerBound: 1 }],
      [key("Noise Two"), { judged: 99, lowerBound: 1 }],
    ]);
    const weights = outletWeights([...posts("Noise One", 20, 0), ...posts("Noise Two", 20, 0)], {
      accuracy,
    });
    expect(evidenceFrom([key("Noise One"), key("Noise Two")], weights)).toBeLessThan(
      CORROBORATION_EVIDENCE,
    );
  });

  it("is today's weight when no inputs are given", () => {
    expect(outletRecords(posts("Alpha", 10, 3))[0]!.weight).toBeCloseTo(0.8, 5);
  });
});
