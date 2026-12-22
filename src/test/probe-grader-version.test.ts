import { expect, it } from "vitest";
import type { Candidate, ExtractedSpec, Extraction } from "@/entities/drone/types";
import { semanticKeyFor } from "@/entities/normalization/semantic";
import type { EvalFixture } from "@/shared/infra/evaluation/evaluation-types";
import { gradeProbe, PROBE_GRADER_VERSION } from "@/shared/infra/evaluation/probe-grade";

/**
 * The verdicts of the grader on fixed readings, per PROBE_GRADER_VERSION. The readings are given as
 * they are stored, normalized, so only the grader and what it calls can change a verdict; a change
 * that does is compared with old checks as if the chain had changed, unless the version is raised.
 *
 * When this fails: raise PROBE_GRADER_VERSION and add a line here. Do not edit the line of a version
 * that has been deployed. A new case starts a new line only if the version changes with it.
 */
const VERDICTS: Record<number, string[]> = {
  2: [
    "point ok/wrong other-value missed/ok near ok/wrong unit missed/ok key missed/ok",
    "up_to ok/wrong at_least ok/wrong greater_than ok/wrong approximate ok/wrong less_than missed/ok",
    "span-top ok/wrong span-bottom missed/ok span-of-a-size missed/ok ten-times missed/ok",
    "count ok/wrong count-less missed/ok count-span missed/ok count-unit missed/ok",
    "text ok/wrong price ok/wrong any-value wrong",
    "own:ok,ok other:missed,wrong entry:ok,ok wrong-entry:wrong,wrong unnamed:missed,missed",
    "unsplit:ok,missed split:ok,ok swapped:ok,wrong nothing:missed,missed",
    "distractor:wrong distractor-elsewhere:ok",
  ],
};

const spec = (key: string, value: number | string, over: Partial<ExtractedSpec> = {}) => ({
  key,
  label: key,
  value,
  ...over,
});
/** A figure read with its wording, in kilometres. */
const read = (
  value: string,
  range: NonNullable<NonNullable<ExtractedSpec["normalized"]>["range"]>,
  key = "range",
) =>
  spec(key, value, {
    normalized: {
      raw: value,
      canonicalUnit: "km",
      ...(range.value !== undefined ? { canonicalValue: range.value } : {}),
      range,
      confidence: 1,
    },
  });
const filed = (over: Partial<Extraction>): Candidate =>
  ({
    id: "c",
    raw: "",
    source: "s",
    createdAt: "",
    tier: 1,
    status: "pending",
    extraction: {
      aliases: [],
      operators: [],
      rfBands: [],
      confidence: 0.9,
      rationale: "",
      specs: [],
      ...over,
    },
  }) as Candidate;
const grade = (
  fx: Partial<EvalFixture> & Pick<Parameters<typeof gradeProbe>[0], "forbidOnTarget">,
  candidates: Candidate[],
) =>
  gradeProbe(
    { id: "f", source: "s", text: "", expect: [], ...fx },
    {
      candidates,
      entryNames: (id) => (id === "lancet" ? ["Lancet-3", "Ланцет-3"] : ["Orlan-10"]),
    },
  )
    .map((c) => c.result)
    .join(",");

it("grades as PROBE_GRADER_VERSION says it does", () => {
  const KM = { semantic: "range.max", value: 40, unit: "km" };
  /** The same figure as an expected and as a forbidden one. */
  const both = (name: string, s: ExtractedSpec, want: EvalFixture["expect"][number]) =>
    `${name} ${grade({ expect: [want] }, [filed({ name: "X", specs: [s] })])}/${grade(
      { forbid: [want] },
      [filed({ name: "X", specs: [s] })],
    )}`;
  const forty = spec("range", 40, { unit: "km" });
  const count = { semantic: "payload.missile.count", value: 8 };
  const systems = (candidates: Candidate[]) =>
    grade({ expectNames: ["Lancet-3"], expect: [{ ...KM, system: "Lancet-3" }] }, candidates);
  const two = (candidates: Candidate[]) =>
    grade(
      {
        expect: [
          { ...KM, system: "Lancet-3" },
          { ...KM, value: 120, system: "Orlan-10" },
        ],
      },
      candidates,
    );
  const far = spec("range", 120, { unit: "km" });

  expect([
    [
      both("point", forty, KM),
      both("other-value", forty, { ...KM, value: 41 }),
      both("near", forty, { ...KM, value: 40.3 }),
      both("unit", spec("range", 40, { unit: "m" }), KM),
      both("key", spec("altitude", 40, { unit: "km" }), KM),
    ].join(" "),
    [
      both("up_to", read("up to 40 km", { max: 40, qualifier: "up_to" }), KM),
      both("at_least", read("at least 40 km", { min: 40, qualifier: "at_least" }), KM),
      both("greater_than", read("over 40 km", { min: 40, qualifier: "greater_than" }), KM),
      both("approximate", read("about 40 km", { value: 40, qualifier: "approximate" }), KM),
      both("less_than", read("under 40 km", { max: 40, qualifier: "less_than" }), KM),
    ].join(" "),
    [
      both("span-top", read("20-40 km", { min: 20, max: 40, qualifier: "range" }), KM),
      both("span-bottom", read("40-90 km", { min: 40, max: 90, qualifier: "range" }), KM),
      both("span-of-a-size", read("20-40 km", { min: 20, max: 40, qualifier: "range" }, "length"), {
        ...KM,
        semantic: "dimension.length",
      }),
      both("ten-times", read("over 400 km", { min: 400, qualifier: "greater_than" }), KM),
    ].join(" "),
    [
      both("count", spec("missiles", "up to 8"), count),
      both("count-less", spec("missiles", "less than 8"), count),
      both("count-span", spec("missiles", "6-8"), count),
      both("count-unit", spec("missiles", "up to 8", { unit: "kg" }), count),
    ].join(" "),
    [
      both("text", spec("guidance", "Optical"), {
        semantic: semanticKeyFor("guidance"),
        value: "optical",
      }),
      both("price", spec("unit_cost", 35000, { unit: "USD" }), {
        semantic: "cost.unit",
        value: 35000,
      }),
      `any-value ${grade({ forbid: [{ semantic: "range.max" }] }, [filed({ name: "X", specs: [forty] })])}`,
    ].join(" "),
    [
      `own:${systems([filed({ name: "Lancet 3", specs: [forty] })])}`,
      `other:${systems([filed({ name: "Orlan-10", specs: [forty] })])}`,
      `entry:${systems([filed({ name: "Ланцет", matchId: "lancet", specs: [forty] })])}`,
      `wrong-entry:${systems([filed({ name: "Lancet-3", matchId: "orlan", specs: [forty] })])}`,
      `unnamed:${systems([filed({ specs: [forty] })])}`,
    ].join(" "),
    [
      `unsplit:${two([filed({ name: "Lancet-3", systems: [{ name: "Lancet-3" }, { name: "Orlan-10" }], specs: [forty] })])}`,
      `split:${two([filed({ name: "Lancet-3", specs: [forty] }), filed({ name: "Orlan-10", specs: [far] })])}`,
      `swapped:${two([filed({ name: "Lancet-3", specs: [forty, far] }), filed({ name: "Orlan-10" })])}`,
      `nothing:${two([])}`,
    ].join(" "),
    [
      `distractor:${grade({ forbidOnTarget: [KM] }, [filed({ name: "X", specs: [forty] })])}`,
      `distractor-elsewhere:${grade({ expectNames: ["Lancet-3"], forbidOnTarget: [KM] }, [
        filed({ name: "Lancet-3" }),
        filed({ name: "Orlan-10", specs: [forty] }),
      ])
        .split(",")
        .at(-1)}`,
    ].join(" "),
  ]).toEqual(VERDICTS[PROBE_GRADER_VERSION]);
});
