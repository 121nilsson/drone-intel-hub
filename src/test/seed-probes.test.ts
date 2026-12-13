import { describe, expect, it } from "vitest";
import { seedFixtures, type SeedAnswerRow } from "@/shared/infra/evaluation/seed-agreement";

const POST = "Шахед-136 має дальність 2500 км і летить зі швидкістю 40 вузлів.";
const row = (over: Partial<SeedAnswerRow>): SeedAnswerRow => ({
  specKey: "range",
  specLabel: "Range",
  value: "2500 km",
  postText: POST,
  answer: "yes",
  ...over,
});

describe("the seed set as known-answer probes", () => {
  it("makes one probe per post: a yes expected, a no forbidden", () => {
    const fx = seedFixtures([
      row({}),
      row({ specKey: "max_speed", specLabel: "Maximum speed", value: "185 km/h", answer: "no" }),
    ]);
    expect(fx).toHaveLength(1);
    expect(fx[0]!.id).toMatch(/^seed-[0-9a-f]{8}$/);
    expect(fx[0]!.expect).toEqual([{ semantic: "range.max", value: 2500, unit: "km" }]);
    expect(fx[0]!.forbid).toEqual([{ semantic: "speed.max", value: 185, unit: "km/h" }]);
    expect(fx[0]!.expectNames).toBeUndefined();
  });

  it("expects the source's own reading, which is the catalogue's conversion in canonical units", () => {
    const fx = seedFixtures([
      row({ specKey: "max_speed", specLabel: "Maximum speed", value: "40 kn (≈ 74.08 km/h)" }),
    ]);
    expect(fx[0]!.expect).toHaveLength(1);
    expect(fx[0]!.expect[0]).toMatchObject({ semantic: "speed.max", unit: "km/h" });
    expect(Number(fx[0]!.expect[0]!.value)).toBeCloseTo(74.08, 1);
  });

  it("leaves out cannot-tell answers and rows without a post", () => {
    expect(seedFixtures([row({ answer: "cannot_tell" }), row({ postText: undefined })])).toEqual(
      [],
    );
  });

  it("keeps neither side of a figure one person said is there and another said is not", () => {
    const fx = seedFixtures([row({ answer: "yes" }), row({ answer: "no" })]);
    expect(fx[0]!.expect).toEqual([]);
    expect(fx[0]!.forbid).toEqual([]);
  });

  it("gives a post the same id every time", () => {
    expect(seedFixtures([row({})])[0]!.id).toBe(seedFixtures([row({})])[0]!.id);
  });
});
