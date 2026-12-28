import { describe, expect, it } from "vitest";
import type { Candidate, Extraction, ExtractedSpec } from "@/entities/drone/types";
import { normalizeExtraction } from "@/entities/normalization/apply";
import type { EvalFixture } from "@/shared/infra/evaluation/evaluation-types";
import { gradeProbe, probeRoute } from "@/shared/infra/evaluation/probe-grade";

const spec = (key: string, value: number, unit: string): ExtractedSpec => ({
  key,
  label: key,
  value,
  unit,
  evidence: `${value} ${unit}`,
});

const cand = (e: Partial<Extraction>): Candidate =>
  ({
    id: crypto.randomUUID(),
    raw: "",
    source: "test",
    createdAt: "",
    tier: 1,
    status: "pending",
    quality: { confidence: 1, specCount: 0, evidenceSpecCount: 0, systemNames: [], risks: [] },
    extraction: {
      aliases: [],
      operators: [],
      specs: [],
      rfBands: [],
      confidence: 0.9,
      rationale: "",
      ...e,
    },
  }) as Candidate;

const entries: Record<string, string[]> = {
  "shahed-136": ["Shahed-136", "Geran-2"],
  "lancet-3": ["Lancet-3"],
};
const entryNames = (id: string) => entries[id] ?? [];

const fx = (f: Partial<EvalFixture>): EvalFixture => ({
  id: "fx",
  source: "test",
  text: "",
  expect: [],
  ...f,
});

describe("grading a figure on its own system, on a post that names several", () => {
  const twoSystems = fx({
    expectNames: ["Geran-2", "Lancet-3"],
    expect: [
      { semantic: "range.max", value: 2500, unit: "km", system: "Geran-2" },
      { semantic: "range.max", value: 40, unit: "km", system: "Lancet-3" },
    ],
  });
  const outcome = (shahedRange: number, lancetRange: number) => ({
    candidates: [
      cand({ name: "Geran-2", matchId: "shahed-136", specs: [spec("range", shahedRange, "km")] }),
      cand({ name: "Lancet-3", matchId: "lancet-3", specs: [spec("range", lancetRange, "km")] }),
    ],
    entryNames,
  });
  const figures = (o: ReturnType<typeof outcome>) =>
    gradeProbe(twoSystems, o)
      .filter((c) => c.kind === "figure")
      .map((c) => c.result);

  it("passes each figure on the system it belongs to", () => {
    expect(figures(outcome(2500, 40))).toEqual(["ok", "ok"]);
  });

  it("calls a figure filed under the other expected system wrong, not right", () => {
    expect(figures(outcome(40, 2500))).toEqual(["wrong", "wrong"]);
  });

  it("does not take one unsplit candidate that lists both systems for each of them", () => {
    const o = {
      candidates: [
        cand({
          name: "Geran-2",
          matchId: "shahed-136",
          systems: [{ name: "Geran-2" }, { name: "Lancet-3" }],
          specs: [spec("range", 2500, "km"), spec("range", 40, "km")],
        }),
      ],
      entryNames,
    };
    const checks = gradeProbe(twoSystems, o).map((c) => [c.kind, c.expected, c.result]);
    expect(checks).toContainEqual(["identity", "Lancet-3", "missed"]);
    expect(checks).toContainEqual(["figure", "range.max = 40 km on Lancet-3", "wrong"]);
  });

  it("calls a figure on a candidate with no name and no entry missed, not filed falsely", () => {
    const o = {
      candidates: [
        cand({ name: "Geran-2", matchId: "shahed-136", specs: [spec("range", 2500, "km")] }),
        cand({ specs: [spec("range", 40, "km")] }),
      ],
      entryNames,
    };
    expect(figures(o)).toEqual(["ok", "missed"]);
  });
});

describe("grading a known-answer probe", () => {
  it("passes a post filed under the system it names, with its figure on that system", () => {
    const checks = gradeProbe(
      fx({
        expectNames: ["Geran-2"],
        expect: [{ semantic: "range.max", value: 2500, unit: "km" }],
      }),
      {
        candidates: [
          cand({ name: "Geran-2", matchId: "shahed-136", specs: [spec("range", 2500, "km")] }),
        ],
        entryNames,
      },
    );
    expect(checks.map((c) => [c.kind, c.result])).toEqual([
      ["identity", "ok"],
      ["figure", "ok"],
    ]);
    expect(checks[0]!.got).toBe("Shahed-136");
    expect(checks[1]!.family).toBe("range");
  });

  it("calls a post matched to an entry that does not answer to its name wrong, and its figures with it", () => {
    const checks = gradeProbe(
      fx({
        expectNames: ["Geran-2"],
        expect: [{ semantic: "range.max", value: 2500, unit: "km" }],
      }),
      {
        candidates: [
          cand({ name: "Geran-2", matchId: "lancet-3", specs: [spec("range", 2500, "km")] }),
        ],
        entryNames,
      },
    );
    expect(checks.map((c) => [c.kind, c.result])).toEqual([
      ["identity", "wrong"],
      ["figure", "wrong"],
    ]);
    expect(checks[0]!.detail).toContain("Lancet-3");
    expect(checks[1]!.detail).toContain("Lancet-3");
  });

  it("takes a system the post gives two names under either, and no other entry", () => {
    const hero = (entry: string, sameSystem?: Record<string, string[]>) =>
      gradeProbe(
        fx({
          expectNames: ["Hero-120"],
          expect: [{ semantic: "range.max", value: 60, unit: "km" }],
          ...(sameSystem ? { sameSystem } : {}),
        }),
        {
          candidates: [cand({ name: "Hero-120", matchId: "e", specs: [spec("range", 60, "km")] })],
          entryNames: () => [entry],
        },
      ).map((c) => c.result);
    const both = { "Hero-120": ["Uvision Hero-120"] };
    expect(hero("HERO 120", both)).toEqual(["ok", "ok"]);
    expect(hero("Uvision Hero-120", both)).toEqual(["ok", "ok"]);
    expect(hero("HERO 400", both)).toEqual(["wrong", "wrong"]);
    expect(hero("Uvision Hero-120")).toEqual(["wrong", "wrong"]);
  });

  it("calls a figure that lands on another system in the same post wrong, not found", () => {
    const checks = gradeProbe(
      fx({
        expectNames: ["Shahed-136"],
        expect: [{ semantic: "range.max", value: 2500, unit: "km" }],
      }),
      {
        candidates: [
          cand({ name: "Shahed-136", matchId: "shahed-136" }),
          cand({ name: "Lancet-3", matchId: "lancet-3", specs: [spec("range", 2500, "km")] }),
        ],
        entryNames,
      },
    );
    expect(checks.find((c) => c.kind === "figure")).toMatchObject({
      result: "wrong",
      got: "2500 km",
      detail: "produced, but on Lancet-3",
    });
  });

  it("counts a figure on an unnamed candidate as found: nothing is filed under a wrong name", () => {
    const checks = gradeProbe(
      fx({
        expectNames: ["Shahed-136"],
        expect: [{ semantic: "range.max", value: 2500, unit: "km" }],
      }),
      { candidates: [cand({ specs: [spec("range", 2500, "km")] })], entryNames },
    );
    expect(checks.map((c) => [c.kind, c.result])).toEqual([
      ["identity", "missed"],
      ["figure", "ok"],
    ]);
  });

  it("reports a missed figure, with the other value it read under the same key", () => {
    const checks = gradeProbe(
      fx({ expect: [{ semantic: "range.max", value: 2500, unit: "km" }] }),
      {
        candidates: [cand({ name: "X", specs: [spec("range", 1800, "km")] })],
        entryNames,
      },
    );
    expect(checks).toEqual([
      expect.objectContaining({
        kind: "figure",
        result: "missed",
        got: "1800 km",
        detail: "another value under the same key",
      }),
    ]);
  });

  it("finds a figure the model copied with its bound, which states the same number", () => {
    const graded = (
      written: { key: string; value: string; unit?: string },
      want: { semantic: string; value: number; unit?: string },
    ) =>
      gradeProbe(fx({ expect: [want] }), {
        candidates: [
          {
            ...cand({ name: "X" }),
            extraction: normalizeExtraction(
              cand({ name: "X", specs: [{ label: written.key, ...written }] }).extraction,
            ).extraction,
          },
        ],
        entryNames,
      })[0]!.result;
    const range = { semantic: "range.max", unit: "km" };
    expect(graded({ key: "range", value: "up to 120 km" }, { ...range, value: 120 })).toBe("ok");
    expect(graded({ key: "range", value: "more than 150 km" }, { ...range, value: 150 })).toBe(
      "ok",
    );
    expect(graded({ key: "range", value: "450–900 km" }, { ...range, value: 900 })).toBe("ok");
    // The bottom of a span is not the maximum, and "less than X" does not state X.
    expect(graded({ key: "range", value: "450–900 km" }, { ...range, value: 450 })).toBe("missed");
    expect(graded({ key: "range", value: "less than 120 km" }, { ...range, value: 120 })).toBe(
      "missed",
    );
    const length = { semantic: "dimension.length", unit: "m" };
    expect(graded({ key: "length", value: "3–4 m" }, { ...length, value: 4 })).toBe("missed");
    // A count has no unit to normalize.
    const count = { semantic: "payload.missile.count" };
    expect(graded({ key: "missiles", value: "up to 48" }, { ...count, value: 48 })).toBe("ok");
    expect(graded({ key: "missiles", value: "up to 48" }, { ...count, value: 8 })).toBe("missed");
  });

  it("calls a forbidden figure produced with a bound wrong too", () => {
    const normalized = normalizeExtraction(
      cand({ name: "X", specs: [{ key: "range", label: "range", value: "over 55 km" }] })
        .extraction,
    ).extraction;
    const [check] = gradeProbe(fx({ forbid: [{ semantic: "range.max", value: 55, unit: "km" }] }), {
      candidates: [{ ...cand({ name: "X" }), extraction: normalized }],
      entryNames,
    });
    expect(check!.result).toBe("wrong");
  });

  it("calls a forbidden figure wrong wherever it is produced, and its absence ok", () => {
    const forbid = [{ semantic: "range.max", value: 5.5, unit: "km" }];
    const produced = gradeProbe(fx({ forbid }), {
      candidates: [cand({ name: "X" }), cand({ name: "Y", specs: [spec("range", 5.5, "km")] })],
      entryNames,
    });
    expect(produced).toEqual([
      expect.objectContaining({ kind: "forbid", result: "wrong", got: "5.5 km" }),
    ]);
    const absent = gradeProbe(fx({ forbid }), { candidates: [cand({ name: "X" })], entryNames });
    expect(absent[0]!.result).toBe("ok");
  });

  it("names the route by the models that answered, and a heuristic-only run as heuristic", () => {
    expect(probeRoute(undefined)).toBe("heuristic");
    expect(
      probeRoute({
        aliases: [],
        operators: [],
        specs: [],
        rfBands: [],
        confidence: 1,
        rationale: "",
        metadata: { schemaVersion: 1, engine: "combined", analyzedAt: "" },
      }),
    ).toBe("heuristic");
    expect(
      probeRoute({
        aliases: [],
        operators: [],
        specs: [],
        rfBands: [],
        confidence: 1,
        rationale: "",
        metadata: {
          schemaVersion: 1,
          engine: "combined",
          models: ["deepseek-v4.1-flash", "glm-5.3-flash", "deepseek-v4.1-flash"],
          analyzedAt: "",
        },
      }),
    ).toBe("deepseek-v4.1-flash + glm-5.3-flash");
  });
});
