import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import type { verifyClaim } from "@/entities/drone/verification";
import type { VerifierRule } from "@/entities/drone/verification-rules";

/**
 * Small hand-built claims for the verifier rules the known-answer corpus does not reach
 * (`verifier-rules.test.ts` says which they are). Each is aimed at one rule and the test holds it
 * to that rule, so a case that stops reaching its branch is found, not silently dropped.
 */

export type VerifyInput = Parameters<typeof verifyClaim>[0];

export interface HandCase {
  /** The rule this case is built to produce (among the checks of its verdict). */
  rule: VerifierRule;
  input: VerifyInput;
}

export const AT = "2026-12-19T00:00:00.000Z";

export const spec = (
  semantic: string,
  unit: string | undefined,
  claims: SpecClaim[],
  key = semantic.replace(".", "_"),
): SpecAttribute => ({
  key,
  label: key,
  ...(unit ? { unit, canonicalUnit: unit } : {}),
  semantic,
  discoveredBy: "ai",
  claims,
});

export const drone = (id: string, name: string, specs: SpecAttribute[] = []): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "RU",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs,
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "",
  updatedAt: "",
});

/** A key given as `undefined` is left out, as the stored claim would not have it. */
type Over = { [K in keyof SpecClaim]?: SpecClaim[K] | undefined };

export const claim = (over: Over = {}): SpecClaim =>
  Object.fromEntries(
    Object.entries({
      id: "c1",
      value: 40,
      raw: "40 km",
      source: "Militarnyi",
      sourceId: "p1",
      date: "2026-12-01T00:00:00.000Z",
      evidence: "a range of 40 km",
      ...over,
    }).filter(([, v]) => v !== undefined),
  ) as unknown as SpecClaim;

const SHAHED = drone("shahed-136", "Shahed-136");
const LANCET = drone("lancet-3", "Lancet-3");
export const CATALOG = [SHAHED, LANCET];

/** The claim as the verifier is called with it: filed under Shahed-136, against both entries. */
const input = (
  s: SpecAttribute,
  c: SpecClaim,
  text: string | undefined,
  more: Partial<VerifyInput> = {},
): VerifyInput => ({
  drone: SHAHED,
  spec: { ...s, claims: [c] },
  claim: c,
  ...(text !== undefined ? { text } : {}),
  catalog: CATALOG,
  at: AT,
  ...more,
});

const range = spec("range.max", "km", []);
const POST = "Shahed-136 has a range of 40 km.";

/**
 * Posts whose quote names no system, so identity is decided by what the post says around it.
 * `quote` is the sentence the claim cites.
 */
const around = (text: string, quote: string, over: Partial<SpecClaim> = {}) =>
  input(range, claim({ evidence: quote, ...over }), text);

export const HAND_CASES: HandCase[] = [
  // evidence_span
  {
    rule: "evidence_span.no_quote",
    input: input(range, claim({ raw: undefined, evidence: undefined }), POST),
  },
  { rule: "evidence_span.post_gone", input: input(range, claim(), undefined) },
  {
    rule: "evidence_span.reference_import",
    input: input(
      range,
      claim({ sourceId: undefined, extractionEngine: "reference", source: "Wikidata" }),
      undefined,
    ),
  },
  {
    rule: "evidence_span.no_source_post",
    input: input(range, claim({ sourceId: undefined }), undefined),
  },
  { rule: "evidence_span.not_found", input: input(range, claim(), "A different post.") },

  // unit_dimension
  {
    rule: "unit_dimension.conflict",
    input: input(range, claim({ sourceUnit: "kg", sourceUnitBasis: "conflict" }), POST),
  },
  {
    rule: "unit_dimension.no_unit_attribute",
    input: input(
      spec("designation", undefined, []),
      claim({ value: "Geran-2", raw: "Geran-2", evidence: "known as Geran-2" }),
      "Shahed-136 is known as Geran-2.",
    ),
  },
  {
    rule: "unit_dimension.unit_unconfirmed",
    input: input(range, claim({ sourceUnit: "km", sourceUnitBasis: "extractor_unverified" }), POST),
  },
  {
    rule: "unit_dimension.unit_missing",
    input: input(range, claim({ sourceUnitBasis: "unknown" }), POST),
  },
  {
    rule: "unit_dimension.value_no_unit",
    // The unit is in the quote, and the attribute has none of its own to give a bare figure.
    input: input(
      spec("range.max", undefined, []),
      claim({ raw: "40", evidence: "a range of 40 km" }),
      POST,
    ),
  },
  {
    rule: "unit_dimension.value_not_measurement",
    // No digit in the value, so no unit is needed, and nothing in it reads as a measurement.
    input: input(
      range,
      claim({ value: "classified", raw: "classified", evidence: "range is classified" }),
      "Shahed-136 range is classified.",
    ),
  },
  {
    rule: "unit_dimension.mismatch",
    input: input(
      range,
      claim({ raw: "40 kg", evidence: "a range of 40 kg" }),
      "Shahed-136 has a range of 40 kg.",
    ),
  },

  // bounds
  {
    rule: "bounds.outside",
    input: input(
      range,
      claim({ value: 90_000, raw: "90,000 km", evidence: "a range of 90,000 km" }),
      "Shahed-136 has a range of 90,000 km.",
    ),
  },
  {
    rule: "bounds.unit_unevidenced",
    input: input(range, claim({ sourceUnitBasis: "unknown" }), POST),
  },
  {
    rule: "bounds.unit_mismatch",
    // "endurance" has no canonical unit of its own, so the entry's "h" stands, and the bounds are in min.
    input: input(
      spec("endurance", "h", [], "flight_time"),
      claim({ value: 5, raw: "5 hours", evidence: "an endurance of 5 hours" }),
      "Shahed-136 has an endurance of 5 hours.",
    ),
  },
  {
    rule: "bounds.no_reading",
    input: input(
      range,
      claim({ value: "classified", raw: "classified", evidence: "range is classified" }),
      "Shahed-136 range is classified.",
    ),
  },
  {
    rule: "bounds.slip_corrected",
    // An applied correction whose own figure is outside the bounds: reachable, though a fix that
    // lands outside them is not one the corrector proposes.
    input: input(
      range,
      claim({
        value: 4_000_000,
        raw: "4000000 km",
        evidence: "a range of 4000000 km",
        autoCorrection: {
          kind: "unit",
          basis: "bounds",
          value: 3_000_000,
          unit: "km",
          applied: true,
          at: AT,
        },
      }),
      "Shahed-136 has a range of 4000000 km.",
    ),
  },
  {
    rule: "bounds.slip_proposed",
    input: input(
      range,
      claim({
        value: 4_000_000,
        raw: "4000000 km",
        evidence: "a range of 4000000 km",
        autoCorrection: {
          kind: "unit",
          basis: "bounds",
          value: 4_000,
          unit: "km",
          applied: false,
          at: AT,
        },
      }),
      "Shahed-136 has a range of 4000000 km.",
    ),
  },

  // identity
  {
    rule: "identity.table_columns",
    input: around(
      "The Shahed-136 is the older of the two.\n\n| Range | 40 km | 900 km |",
      "| Range | 40 km | 900 km |",
    ),
  },
  {
    rule: "identity.post_names_this",
    input: around(
      "It has a range of 40 km. Crews know the Shahed-136.",
      "It has a range of 40 km.",
    ),
  },
  {
    rule: "identity.no_text",
    input: input(range, claim({ raw: undefined, evidence: undefined }), undefined),
  },
  {
    rule: "identity.competitor_anchor",
    // The claim's own anchor names another system, and the post names both: the anchor is what
    // closes the path (precedence 2), not "the post names another system" (3).
    input: input(
      range,
      claim({
        evidence: "The type has a range of 40 km.",
        contextAnchor: "The Lancet-3 is a loitering munition.",
      }),
      "Shahed-136 is in service. The Lancet-3 is a loitering munition. The type has a range of 40 km.",
    ),
  },
  {
    rule: "identity.price",
    input: input(
      spec("cost.unit", "USD", [], "unit_cost"),
      claim({ value: 20_000, raw: "$20,000", evidence: "The cost is $20,000 each." }),
      "Shahed-136 launches continue. The cost is $20,000 each.",
    ),
  },
  {
    rule: "identity.quote_not_located",
    // Five sentences: the quote is looked for in runs of at most four.
    input: around(
      "Shahed-136 was seen. Alpha one. Beta two. Gamma three. Delta four. Epsilon: range of 40 km.",
      "Alpha one. Beta two. Gamma three. Delta four. Epsilon: range of 40 km.",
    ),
  },
  {
    rule: "identity.post_names_this",
    // Named only after the figure.
    input: around(
      "It has a range of 40 km. The maker showed Shahed-136.",
      "It has a range of 40 km.",
    ),
  },

  // target
  {
    rule: "target.names_target",
    input: input(
      spec("range.detection", "km", [], "detection_range_micro_drones"),
      claim({ value: 3, raw: "3 km", evidence: "micro drones as far away as 3 km" }),
      "Shahed-136 radar sees micro drones as far away as 3 km, and vehicles at 12 km.",
    ),
  },
  {
    rule: "target.other_target",
    input: input(
      spec("range.detection", "km", [], "detection_range_micro_drones"),
      claim({ value: 12, raw: "12 km", evidence: "vehicles at 12 km" }),
      "Shahed-136 radar sees micro drones as far away as 3 km, and vehicles at 12 km.",
    ),
  },

  // value_in_quote
  {
    rule: "value_in_quote.sentence_reading",
    input: input(
      spec("cost.unit", "USD", [], "unit_cost"),
      claim({
        value: 1_000_000,
        raw: "has declared cost of less than $1 million per unit, engagement range up to 1,500 kilometers, and warhead up to 200 kilograms",
        evidence:
          "has declared cost of less than $1 million per unit, engagement range up to 1,500 kilometers, and warhead up to 200 kilograms",
      }),
      "Shahed-136 has declared cost of less than $1 million per unit, engagement range up to 1,500 kilometers, and warhead up to 200 kilograms.",
    ),
  },
  {
    rule: "value_in_quote.not_applicable",
    input: input(range, claim({ evidence: undefined }), POST),
  },
  {
    rule: "value_in_quote.words_stated",
    input: input(
      spec("engine", undefined, []),
      claim({
        value: "diesel engine",
        raw: "diesel engine",
        evidence: "powered by a diesel engine",
      }),
      "Shahed-136 is powered by a diesel engine.",
    ),
  },
  {
    rule: "value_in_quote.words_missing",
    input: input(
      spec("engine", undefined, []),
      claim({ value: "diesel engine", raw: "diesel engine", evidence: "powered by a piston unit" }),
      "Shahed-136 is powered by a piston unit.",
    ),
  },

  // attribute_words
  {
    rule: "attribute_words.altitude_distance",
    input: input(
      spec("altitude.max", "km", []),
      claim({ value: 20, raw: "20 km", evidence: "hit targets up to 20 km away" }),
      "Shahed-136 can hit targets up to 20 km away.",
    ),
  },
  {
    rule: "attribute_words.top_speed_as_cruise",
    input: input(
      spec("speed.cruise", "km/h", []),
      claim({ value: 150, raw: "150 km/h", evidence: "a speed of up to 150 km/h" }),
      "Shahed-136 flies at a speed of up to 150 km/h.",
    ),
  },
  {
    rule: "attribute_words.cruise_speed_as_top",
    input: input(
      spec("speed.max", "km/h", []),
      claim({ value: 150, raw: "150 km/h", evidence: "a cruise speed of 150 km/h" }),
      "Shahed-136 has a cruise speed of 150 km/h.",
    ),
  },
  {
    rule: "attribute_words.program_figure",
    input: input(
      spec("order_backlog", undefined, []),
      claim({ value: 40, raw: "40 aircraft", evidence: "an order backlog of 40 aircraft" }),
      "Shahed-136 has an order backlog of 40 aircraft.",
    ),
  },
  {
    rule: "attribute_words.plan",
    input: around(
      "Shahed-136 is being upgraded. The maker plans to extend the range to 40 km.",
      "The maker plans to extend the range to 40 km.",
    ),
  },
  {
    rule: "attribute_words.wider_platform",
    input: around(
      "Shahed-136 is shown. The broader Valkyrie platform can travel 40 km.",
      "The broader Valkyrie platform can travel 40 km.",
    ),
  },
  {
    rule: "attribute_words.cost_of_use",
    input: input(
      spec("cost.unit", "USD", [], "unit_cost"),
      claim({ value: 1.5, raw: "$1.50", evidence: "firing cost of $1.50 per shot" }),
      "Shahed-136 has a firing cost of $1.50 per shot.",
    ),
  },
  {
    rule: "attribute_words.deal_value",
    input: input(
      spec("unit_cost", "USD", [], "unit_cost"),
      claim({
        value: "$11 million",
        raw: "$11 million",
        evidence: "The Shahed-136 kits came under an $11 million order.",
      }),
      "The Shahed-136 kits came under an $11 million order.",
    ),
  },
  {
    rule: "attribute_words.number_in_name",
    input: input(
      spec("missiles", undefined, [], "missiles"),
      claim({
        value: "4 missile",
        raw: "4 missile",
        evidence: "Shahed-136 is not the Arrow 4 missile.",
      }),
      "Shahed-136 is not the Arrow 4 missile.",
    ),
  },
  {
    rule: "attribute_words.traded_count",
    input: input(
      spec("missiles", undefined, [], "missiles"),
      claim({
        value: "400 missiles",
        raw: "400 missiles",
        evidence: "Iran ordered 400 missiles for Shahed-136.",
      }),
      "Iran ordered 400 missiles for Shahed-136.",
    ),
  },
  {
    rule: "attribute_words.one_flight",
    input: input(
      spec("range", "km", [], "range"),
      claim({ value: "40 km", raw: "40 km", evidence: "The Shahed-136 flew 40 km on Monday." }),
      "The Shahed-136 flew 40 km on Monday.",
    ),
  },
  {
    rule: "attribute_words.planned_figure",
    input: input(
      spec("range", "km", [], "range"),
      claim({
        value: "400 km",
        raw: "400 km",
        evidence: "The Shahed-136 has a planned range of 400 km.",
      }),
      "The Shahed-136 has a planned range of 400 km.",
    ),
  },
  {
    rule: "attribute_words.programme_money",
    input: input(
      spec("unit_cost", "USD", [], "unit_cost"),
      claim({
        value: "$1.5 billion",
        raw: "$1.5 billion",
        evidence: "The Shahed-136 has brought in $1.5 billion.",
      }),
      "The Shahed-136 has brought in $1.5 billion.",
    ),
  },
  {
    rule: "attribute_words.without_it",
    input: input(
      spec("guidance", undefined, [], "guidance"),
      claim({ value: "GPS", raw: "GPS", evidence: "The Shahed-136 flies in GPS-denied areas." }),
      "The Shahed-136 flies in GPS-denied areas.",
    ),
  },
  {
    rule: "attribute_words.speed_limit",
    input: input(
      spec("speed", "km/h", [], "speed"),
      claim({
        value: "161 km/h",
        raw: "161 km/h",
        evidence: "A 161 km/h speed limit stops the Shahed-136.",
      }),
      "A 161 km/h speed limit stops the Shahed-136.",
    ),
  },
  {
    rule: "attribute_words.target_speed",
    input: input(
      spec("speed", "km/h", [], "speed"),
      claim({
        value: "60 km/h",
        raw: "60 km/h",
        evidence: "Shahed-136 tracks a target flying at 60 km/h.",
      }),
      "Shahed-136 tracks a target flying at 60 km/h.",
    ),
  },
  {
    rule: "attribute_words.on_water",
    input: input(
      spec("range_land", "km", [], "range_land"),
      claim({ value: "8 km", raw: "8 km", evidence: "The Shahed-136 covers 8 km on water." }),
      "The Shahed-136 covers 8 km on water.",
    ),
  },
  {
    rule: "attribute_words.on_land",
    input: input(
      spec("range_water", "km", [], "range_water"),
      claim({
        value: "60 km",
        raw: "60 km",
        evidence: "The Shahed-136 covers 60 km on land and up to 8 km on water.",
      }),
      "The Shahed-136 covers 60 km on land and up to 8 km on water.",
    ),
  },
  {
    rule: "attribute_words.radius",
    input: input(
      range,
      claim({
        value: "110 km",
        raw: "110 km",
        evidence: "The Shahed-136 has a flight radius of up to 110 km.",
      }),
      "The Shahed-136 has a flight radius of up to 110 km.",
    ),
  },
  {
    rule: "attribute_words.bare_count",
    input: input(
      spec("hull_length", undefined, [], "hull_length"),
      claim({ value: "three", raw: "three", evidence: "fielded three Corsair drone boats" }),
      "Shahed-136 fielded three Corsair drone boats.",
    ),
  },
  {
    rule: "attribute_words.sentence_tail",
    input: input(
      range,
      claim({ value: "long as 40 km", raw: "long as 40 km", evidence: "is as long as 40 km" }),
      "Shahed-136 has a range that is as long as 40 km.",
    ),
  },
  {
    rule: "attribute_words.covers_whole",
    input: input(
      range,
      claim({
        value: "including 40 km of reserve",
        raw: "including 40 km of reserve",
        evidence: "including 40 km of reserve",
      }),
      "Shahed-136 range, including 40 km of reserve.",
    ),
  },
  {
    rule: "attribute_words.class_figure",
    input: input(
      spec("altitude", "km", [], "altitude"),
      claim({ value: "5 km", raw: "5 km", evidence: "an altitude of 5 km" }),
      "Shahed-136 is flown against Group 3 UAVs having a mass of 600 kg and an altitude of 5 km.",
    ),
  },
  {
    rule: "attribute_words.other_end",
    input: input(
      spec("altitude_max", "km", [], "altitude_max"),
      claim({ value: "1 km", raw: "1 km", evidence: "altitudes between 1 and 4 km" }),
      "The Shahed-136 flies at altitudes between 1 and 4 km.",
    ),
  },
  {
    rule: "attribute_words.muzzle_velocity",
    input: input(
      spec("speed", "m/s", [], "speed"),
      claim({ value: "960 m/s", raw: "960 m/s", evidence: "a muzzle velocity of 960 m/s" }),
      "The Shahed-136 has guns with a muzzle velocity of 960 m/s.",
    ),
  },
  {
    rule: "attribute_words.part_price",
    input: input(
      spec("unit_cost", undefined, [], "unit_cost"),
      claim({ value: "$200", raw: "$200", evidence: "the electronics cost $200" }),
      "In the Shahed-136 the electronics cost $200.",
    ),
  },
  {
    rule: "attribute_words.no_figure",
    input: input(
      range,
      claim({
        value: "behind obstacles",
        raw: "behind obstacles",
        evidence: "reaches behind obstacles",
      }),
      "Shahed-136 reaches behind obstacles.",
    ),
  },

  // The evidence names the entry and another system: "faster than the Shahed-136 it evolved from".
  {
    rule: "identity.both_named",
    input: around(
      "The Lancet-3 and the Shahed-136 differ, with a range of 40 km.",
      "The Lancet-3 and the Shahed-136 differ, with a range of 40 km.",
    ),
  },

  // The post has the name only in that of another system.
  {
    rule: "identity.namesake",
    input: input(range, claim(), "The Sea Lancet has a range of 40 km.", {
      drone: { ...LANCET, name: "Lancet" },
      catalog: [{ ...LANCET, name: "Lancet" }],
    }),
  },

  // image_text
  {
    rule: "image_text.model_read",
    input: input(range, claim(), "Shahed-136 launches continue.", {
      imageText: "Shahed-136 has a range of 40 km.",
    }),
  },
];
