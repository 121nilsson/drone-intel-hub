import { describe, expect, it } from "vitest";
import { briefLine, shownBrief } from "@/entities/drone/brief-standing";
import type { SpecAttribute, SpecClaim } from "@/entities/drone/types";

const claim = (value: number | string, unit: string, state?: string) =>
  ({
    value,
    raw: `${value} ${unit}`,
    sourceUnit: unit,
    sourceUnitBasis: "value_text",
    source: "A · https://a.example",
    sourceId: "a|1",
    date: "2026-12-01T00:00:00.000Z",
    ...(state ? { verification: { state, checks: [] } } : {}),
  }) as unknown as SpecClaim;
const spec = (label: string, semantic: string, unit: string, ...claims: SpecClaim[]) =>
  ({
    key: label.toLowerCase(),
    label,
    semantic,
    unit,
    discoveredBy: "ai",
    claims,
  }) as SpecAttribute;

const range = spec(
  "Range",
  "range.max",
  "km",
  claim(2000, "km", "uncertain"),
  claim(9000, "km", "rejected"),
);
const speed = spec("Speed", "speed.max", "km/h", claim(200, "km/h", "verified"));
const brief = (over: object) => ({
  overview: "",
  verified: [],
  caveats: [],
  provenance: [],
  nextChecks: [],
  ...over,
});

describe("a line of the brief", () => {
  it("carries the standing the catalogue gives its figures now, in whatever unit it is written", () => {
    const line = briefLine("It flies 2,000 km (1,243 miles) at 200 km/h.", [range, speed])!;
    expect(line.figures.map((f) => [f.label, f.standing])).toEqual([
      ["Range", "unconfirmed"],
      ["Range", "unconfirmed"],
      ["Speed", "confirmed"],
    ]);
  });

  it("is left out when it states a figure that was ruled out", () => {
    expect(briefLine("A range of 9,000 km is claimed.", [range])).toBeUndefined();
  });

  it("is left out when it says itself how firm something is", () => {
    for (const text of [
      "The range is confirmed.",
      "Range is unverified.",
      "The figure has low confidence.",
      "The weight comes from a single Defense News report.",
      "Consensus puts it at 200 km/h.",
    ])
      expect(briefLine(text, [range, speed]), text).toBeUndefined();
  });

  it("says a figure no claim states is not among the catalogue's", () => {
    expect(briefLine("It can reach 1,000 kph.", [speed])!.figures).toEqual([
      { text: "1,000 kph", standing: "unknown", disputed: false },
    ]);
  });

  it("prefers the attribute the sentence names when two hold the same number", () => {
    const height = spec("Altitude", "altitude.max", "km", claim(5, "km", "verified"));
    const reach = spec("Range", "range.max", "km", claim(5, "km", "uncertain"));
    expect(briefLine("Its range is 5 km.", [height, reach])!.figures[0]).toMatchObject({
      label: "Range",
      standing: "unconfirmed",
    });
  });

  it("takes no figure from a name or a date", () => {
    expect(briefLine("The Geran-2 was shown on October 12, 2025.", [range])!.figures).toEqual([]);
  });
});

describe("the brief as shown", () => {
  it("keeps the overview free of figures, lists them with their standing and counts what went", () => {
    const shown = shownBrief(
      brief({
        overview:
          "It is a long-range attack drone. **It reaches 2,000 km.** Its speed is well corroborated.",
        verified: ["It flies at 200 km/h.", "It once flew 9,000 km."],
        caveats: ["The range is disputed.", "Reports mix two variants."],
        nextChecks: ["Ask the maker."],
      }),
      [range, speed],
    );
    expect(shown.overview).toBe("It is a long-range attack drone.");
    expect(shown.facts.map((f) => f.text)).toEqual([
      "It reaches 2,000 km.",
      "It flies at 200 km/h.",
    ]);
    expect(shown.caveats).toEqual(["Reports mix two variants."]);
    expect(shown.leftOut).toBe(3);
  });
});
