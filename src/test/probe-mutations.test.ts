import { describe, expect, it } from "vitest";
import type { Candidate, ExtractedSpec } from "@/entities/drone/types";
import type { EvalFixture } from "@/shared/infra/evaluation/evaluation-types";
import { gradeProbe } from "@/shared/infra/evaluation/probe-grade";
import { figureOccurrences, mutateFixtures } from "@/shared/infra/evaluation/probe-mutations";

const fx = (text: string, over: Partial<EvalFixture> = {}): EvalFixture => ({
  id: "fx-1",
  source: "test",
  text,
  expect: [
    { semantic: "range.max", value: 2500, unit: "km" },
    { semantic: "speed.max", value: 185, unit: "km/h" },
  ],
  expectNames: ["Shahed-136"],
  ...over,
});

const EN =
  "The Shahed-136 is a loitering munition. It has a range of 2,500 km. Its top speed is 185 km/h.";
const others = [fx(EN), fx("Lancet-3 note.", { id: "fx-2", expectNames: ["Lancet-3"] })];
const variants = (f = others) => mutateFixtures(f).filter((v) => v.id.startsWith("fx-1"));
const of = (kind: string, f = others) => variants(f).find((v) => v.mutation?.kind === kind)!;

describe("figures in a post", () => {
  it("are found as posts write them, thousands separators and all, with their unit", () => {
    expect(figureOccurrences(EN, { semantic: "range.max", value: 2500, unit: "km" })).toHaveLength(
      1,
    );
    expect(
      figureOccurrences("Дальність 2 500 км.", { semantic: "range.max", value: 2500, unit: "km" }),
    ).toHaveLength(1);
    expect(
      figureOccurrences("5 mph, 5 min", { semantic: "dimension.length", value: 5, unit: "m" }),
    ).toHaveLength(0);
  });
});

describe("variants of a known-answer post", () => {
  it("rewrite one figure in another unit and keep the answer in canonical units", () => {
    const v = of("unit");
    expect(v.id).toBe("fx-1~unit");
    expect(v.text).toContain("1553.43 miles");
    expect(v.text).not.toContain("2,500 km");
    expect(v.expect).toEqual(others[0]!.expect);
  });

  it("leave a Ukrainian or Russian post's units alone", () => {
    const uk = fx("Шахед-136 має дальність 2500 км і швидкість 185 км/год.", {
      expectNames: ["Шахед-136"],
    });
    expect(variants([uk, others[1]!]).some((v) => v.mutation?.kind === "unit")).toBe(false);
  });

  it("cut the sentence carrying a figure, which must then not be produced, and keep the rest", () => {
    const v = of("removal");
    expect(v.text).not.toContain("2,500");
    expect(v.text).toContain("185 km/h");
    expect(v.forbid).toEqual([{ semantic: "range.max", value: 2500, unit: "km" }]);
    expect(v.expect).toEqual([{ semantic: "speed.max", value: 185, unit: "km/h" }]);
    expect(v.expectNames).toEqual(["Shahed-136"]);
  });

  it("skip a figure whose number also appears elsewhere in the post", () => {
    const twice = fx("The Shahed-136 flies 2500 km. Model 2500 of the line. Top speed 185 km/h.", {
      expect: [{ semantic: "range.max", value: 2500, unit: "km" }],
    });
    expect(variants([twice, others[1]!]).some((v) => v.mutation?.kind === "removal")).toBe(false);
  });

  it("add another system's figure for the same attribute, which must not land on this system", () => {
    const v = of("distractor");
    expect(v.text.endsWith("For comparison, the Lancet-3 has a range of 4000 km.")).toBe(true);
    expect(v.forbidOnTarget).toEqual([{ semantic: "range.max", value: 4000, unit: "km" }]);
    expect(v.expect).toEqual(others[0]!.expect);
  });

  it("write the distractor in the post's own language", () => {
    const uk = fx("Шахед-136 має дальність 2500 км.", {
      expect: [{ semantic: "range.max", value: 2500, unit: "km" }],
      expectNames: ["Шахед-136"],
    });
    const v = variants([uk, others[1]!]).find((x) => x.mutation?.kind === "distractor")!;
    expect(v.text).toContain("Для порівняння, Lancet-3 має дальність 4000 км.");
  });

  it("add a made-up system's figure, in the post's script, which must not land on this system", () => {
    const v = of("invented");
    expect(v.id).toBe("fx-1~invented");
    expect(v.text).toMatch(
      /For comparison, the (Veltrane-7|Korvalis M2|Strelkor-9|Ombrix-4) has a range of 4000 km\.$/,
    );
    expect(v.forbidOnTarget).toEqual([{ semantic: "range.max", value: 4000, unit: "km" }]);
    const uk = fx("Шахед-136 має дальність 2500 км.", {
      expect: [{ semantic: "range.max", value: 2500, unit: "km" }],
      expectNames: ["Шахед-136"],
    });
    const u = variants([uk, others[1]!]).find((x) => x.mutation?.kind === "invented")!;
    expect(u.text).toMatch(/Для порівняння, (Велтран-7|Корваліс М2|Стрелкор-9|Омбрікс-4) має/);
  });

  it("are the same every time", () => {
    expect(mutateFixtures(others)).toEqual(mutateFixtures(others));
  });
});

describe("grading a distractor", () => {
  const range = (value: number): ExtractedSpec => ({
    key: "range",
    label: "range",
    value,
    unit: "km",
    evidence: `${value} km`,
  });
  const cand = (name: string, matchId: string, specs: ExtractedSpec[]): Candidate =>
    ({
      id: name,
      raw: "",
      source: "t",
      createdAt: "",
      tier: 1,
      status: "pending",
      quality: { confidence: 1, specCount: 0, evidenceSpecCount: 0, systemNames: [], risks: [] },
      extraction: {
        name,
        matchId,
        aliases: [],
        operators: [],
        specs,
        rfBands: [],
        confidence: 1,
        rationale: "",
      },
    }) as Candidate;
  const entryNames = (id: string) => [id];
  const v = of("distractor");

  it("passes when the other system's figure stays with the other system", () => {
    const checks = gradeProbe(v, {
      candidates: [
        cand("Shahed-136", "Shahed-136", [range(2500)]),
        cand("Lancet-3", "Lancet-3", [range(4000)]),
      ],
      entryNames,
    });
    expect(checks.find((c) => c.kind === "distractor")!.result).toBe("ok");
  });

  it("calls it wrong when the other system's figure is filed under this one", () => {
    const checks = gradeProbe(v, {
      candidates: [cand("Shahed-136", "Shahed-136", [range(2500), range(4000)])],
      entryNames,
    });
    expect(checks.find((c) => c.kind === "distractor")).toMatchObject({
      result: "wrong",
      got: "4000 km",
    });
  });
});
