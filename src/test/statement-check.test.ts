import { describe, expect, it } from "vitest";
import { statementVerdict } from "@/entities/drone/statement-check";
import type { SpecAttribute } from "@/entities/drone/types";

const spec = (key: string, unit?: string): SpecAttribute => ({
  key,
  label: key,
  ...(unit ? { unit, canonicalUnit: unit } : {}),
  claims: [],
  discoveredBy: "ai",
});

/** The claims the formal audit answered "no" to although the verifier had passed them. */
const audited: [string, SpecAttribute, string, string][] = [
  [
    "order backlog",
    spec("order_backlog"),
    "40 aircraft",
    "As of September 2026, the L-39NG Skyfox order backlog stood at 40 aircraft.",
  ],
  [
    "a quantity that is only planned",
    spec("quantity"),
    "five",
    "Now we will build five Vectis aircraft with our own investment, Taiclet said.",
  ],
  [
    "an additional quantity under discussion",
    spec("additional_quantity"),
    "12 aircraft",
    "The delivery of an additional 12 L-39NGs is being discussed.",
  ],
  [
    "a development time",
    spec("development_time"),
    "15 months",
    "The latest tests took Block 2C+RM from concept to testing in 15 months.",
  ],
  [
    "a target range",
    spec("range", "km"),
    "range to at least 1,000 kilometers",
    "Lockheed Martin competes to extend PrSM missile range to at least 1,000 kilometers",
  ],
  [
    "the wider platform's range",
    spec("range", "km"),
    "3,000 nautical miles (≈ 5556 km)",
    "Kratos states that the broader Valkyrie platform can travel more than 3,000 nautical miles.",
  ],
  [
    "a price with no figure",
    spec("unit_price"),
    "millions of dollars",
    "The system costs millions of dollars.",
  ],
];

describe("statementVerdict", () => {
  it.each(audited)("doubts %s", (_name, attribute, value, passage) => {
    const v = statementVerdict(attribute, value, passage);
    expect(v).toMatchObject({ applicable: true, verdict: "uncertain" });
  });

  it("says nothing about an ordinary stated property", () => {
    const plain: [SpecAttribute, string, string][] = [
      [spec("range", "km"), "250 km", "The missile has a range of 250 km."],
      [spec("range", "km"), "up to 30 km", "It can engage targets up to 30 km away."],
      [spec("max_speed", "km/h"), "Mach 0.86", "Top speed is Mach 0.86."],
      [spec("length", "m"), "2.9 metres", "The drone is 2.9 metres long."],
      [
        spec("range", "km"),
        "3,000 nautical miles (≈ 5556 km)",
        "It can travel 3,000 nautical miles.",
      ],
      [spec("range", "km"), "до 30 км", "Дальність дії до 30 км."],
      [spec("unit_price"), "$15,000", "Each costs $15,000."],
      [spec("range", "km"), "range of 20 kilometers", "It has a range of 20 kilometers."],
      [spec("warhead", "kg"), "30kg warhead", "It carries a 30kg warhead."],
    ];
    for (const [attribute, value, passage] of plain)
      expect(statementVerdict(attribute, value, passage), value).toEqual({ applicable: false });
  });

  it("never fails a claim, only doubts it", () => {
    for (const [, attribute, value, passage] of audited)
      expect(statementVerdict(attribute, value, passage)).not.toHaveProperty("verdict", "fail");
  });
});
