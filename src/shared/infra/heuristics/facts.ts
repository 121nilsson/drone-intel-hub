import type { ExtractedSpec } from "@/entities/drone/types";
import { parseMoney } from "@/entities/normalization/currency";
import { semanticKeyFor } from "@/entities/normalization/semantic";
import { ExtractedSpecSchema } from "@/shared/contracts/extraction.schema";
import type { RuleSnapshot } from "@/shared/contracts/rules";
import { alt, unit } from "@/shared/lexicons";
import { END, NUMBER, num, type AddSpec, type Taken } from "./extractors/common";
import { extractCuas } from "./extractors/cuas";
import { applyContextFilters, extractDynamicCues, labelForKey } from "./extractors/dynamic";
import {
  extractCountedEquipment,
  extractGuidance,
  extractPropulsion,
  extractSensors,
  type ObservationSink,
} from "./extractors/observations";
import { extractFrames } from "./extractors/frames";
import { extractShorad } from "./extractors/shorad";
import { extractStructure } from "./extractors/structure";
import { extractUav } from "./extractors/uav";
import { extractUgv } from "./extractors/ugv";
import { extractUsv } from "./extractors/usv";
import { extractContractValue, extractUnitPrice } from "./pricing";

export interface Facts extends ObservationSink {
  specs: ExtractedSpec[];
}

/**
 * Spec extractors, run in order: display order, first-wins dedupe, and who takes a figure first.
 * A new system class goes before extractFrames, which reads the figures no cue took.
 */
export const SPEC_EXTRACTORS: Array<(raw: string, add: AddSpec, taken: Taken) => void> = [
  extractUav,
  extractUgv,
  extractUsv,
  extractCuas,
  extractShorad,
  extractStructure,
  extractFrames,
];

/** Unit price, else contract-scale value under its own key - never mixed. */
function extractMoney(raw: string, add: AddSpec, scales: RuleSnapshot["scales"] = []) {
  const unit = extractUnitPrice(raw, scales);
  if (unit) {
    const money = parseMoney(unit.value, scales);
    if (money) {
      // The sentence is the evidence; the claim's own reading is the price and its bound ("less
      // than $1 million"). Stored as the sentence, the audit showed a sentence as the value and
      // the bound was lost behind it.
      add(
        "unit_cost",
        "Unit Cost / Price",
        money.amount,
        money.currency,
        unit.evidence,
        unit.phrase,
      );
      return;
    }
  }
  const deal = extractContractValue(raw, scales);
  if (deal)
    add("contract_value", "Contract value", deal.value, undefined, deal.evidence, deal.phrase);
}

/**
 * Fiber-spool length ("recoiled 30 km of fiber", "10 км оптоволокна"); a spec claim, so the same
 * schema gate. Only whitespace (and the lexicon's "of") may sit between the length and the fiber
 * word: "a range of 20 km, fiber-optic control" is a range.
 */
const FIBER_SPOOL = new RegExp(
  String.raw`(${NUMBER})\s*${unit("km")}${END}\s+${alt((l) => l.observations.fiberSpool)}`,
  "giu",
);

function extractFiberSpool(raw: string, add: AddSpec) {
  for (const m of raw.matchAll(FIBER_SPOOL)) {
    const value = num(m[1]!);
    if (Number.isFinite(value)) add("fiber_spool", "Fiber spool length", value, "km", m[0]);
  }
}

function buildSpec(
  key: string,
  label: string,
  value: number | string,
  unit: string | undefined,
  evidence: string,
  raw = evidence,
): ExtractedSpec {
  const semantic = semanticKeyFor(key, label);
  return {
    key,
    label,
    value,
    ...(unit ? { unit } : {}),
    ...(semantic !== key ? { semantic } : {}),
    raw,
    evidence,
  };
}

/** Re-key a claim (context-filter reroute); the label is the target key's own, so semantics agree. */
const relabel = (s: ExtractedSpec, key: string) =>
  buildSpec(key, labelForKey(key), s.value, s.unit, s.evidence ?? s.raw ?? "");

/**
 * Every heuristic fact in `raw`: spec claims plus payload, sensor, component and guidance
 * observations. `rules` adds dynamic cue vocabulary and context filters on top of the static
 * lexicons; without it the output is exactly the static engine's.
 */
export function extractFacts(raw: string, rules?: RuleSnapshot): Facts {
  const facts: Facts = { specs: [], payloads: [], sensors: [], components: [], guidance: [] };
  const seen = new Set<string>();
  const add: AddSpec = (key, label, value, unit, evidence, raw) => {
    const token = `${key}|${String(value)}|${unit ?? ""}|${evidence}`;
    if (seen.has(token)) return;
    // Same boundary as AI output: a malformed spec is skipped, not the whole extraction.
    const spec = buildSpec(key, label, value, unit, evidence, raw);
    if (!ExtractedSpecSchema.safeParse(spec).success) return;
    seen.add(token);
    facts.specs.push(spec);
  };

  const taken: Taken = new Set();
  for (const x of SPEC_EXTRACTORS) x(raw, add, taken);
  if (rules?.cues.length) {
    // A dynamic cue only fills gaps: a figure a static cue already read is not restated.
    const known = (key: string, value: number | string, unit?: string) =>
      facts.specs.some((s) => s.key === key && s.value === value && s.unit === unit);
    // One cue at a time, so the specs it adds are the ones tagged with its id.
    for (const c of rules.cues) {
      const before = facts.specs.length;
      extractDynamicCues(
        raw,
        (key, label, value, unit, evidence) => {
          if (!known(key, value, unit)) add(key, label, value, unit, evidence);
        },
        [c],
      );
      for (const s of facts.specs.slice(before)) s.ruleIds = [c.id];
    }
  }
  extractCountedEquipment(raw, add, facts);
  extractSensors(raw, facts);
  extractGuidance(raw, add, facts);
  extractPropulsion(raw, facts);
  extractMoney(raw, add, rules?.scales);
  extractFiberSpool(raw, add);
  if (rules?.filters.length)
    facts.specs = applyContextFilters(raw, facts.specs, rules.filters, relabel);
  facts.guidance = [...new Set(facts.guidance)];
  return facts;
}
