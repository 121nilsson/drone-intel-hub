import type { ExtractedSpec, Extraction, RFLink, RFRole } from "@/entities/drone/types";
import { sourceUnitFor } from "./claim-source-unit";
import { parseMoney, parseMoneyRange } from "./currency";
import { normalizeDate } from "./dates";
import { normalizeRF, intersectBands, type NormalizedRFLink, type NormalizedRFRole } from "./rf";
import { canonicalUnitForSemantic, semanticKeyFor } from "./semantic";
import { notStated, resolveTerm, SEEDED_TERMS, type TaxonomyTerm } from "./taxonomy";
import { normalizeQuantityLoose, rebaseQuantity } from "./units";

export interface UnknownTerm {
  taxonomy: string;
  rawTerm: string;
}

export interface NormalizedExtraction {
  extraction: Extraction;
  unknowns: UnknownTerm[];
}

const ROLES: readonly NormalizedRFRole[] = [
  "uplink",
  "downlink",
  "video",
  "gnss",
  "antijam",
  "telemetry",
  "tether",
  "unknown",
];

function asRole(role: NormalizedRFRole): RFRole {
  return ROLES.includes(role) ? role : "unknown";
}

export function toRFLink(link: NormalizedRFLink): RFLink {
  return {
    role: asRole(link.role),
    band: link.raw,
    ...(link.freqMHz ? { freqMHz: link.freqMHz } : {}),
    ...(link.ieeeBands.length ? { ieeeBands: link.ieeeBands } : {}),
    ...(link.natoBands.length ? { natoBands: link.natoBands } : {}),
    ...(link.protocols?.length ? { protocols: link.protocols } : {}),
    ...(link.isFiberOptic ? { isFiberOptic: true } : {}),
    confidence: link.confidence,
    ...(link.tacticalTag ? { tacticalTag: link.tacticalTag } : {}),
  };
}

/** Same role and either the same raw band or an overlapping frequency. Different roles stay distinct. */
export function sameRfLink(a: RFLink, b: RFLink): boolean {
  if (a.role !== b.role) return false;
  if (a.band.trim().toLowerCase() === b.band.trim().toLowerCase()) return true;
  return !!(a.freqMHz && b.freqMHz && intersectBands(a.freqMHz, b.freqMHz));
}

const isPoint = (l: RFLink) => !!l.freqMHz && l.freqMHz[0] === l.freqMHz[1];

/**
 * The entry's links without the two ends of the span that joins them. Until 2026-12-29 a span was
 * read as two frequencies, "5 MHz-6 GHz" as 5 MHz and 6 GHz. Only where both ends stand there with
 * the span's role: one of them alone may be a frequency a report gave.
 */
function withoutEnds(rf: RFLink[], span: RFLink): RFLink[] {
  if (!span.freqMHz || isPoint(span)) return rf;
  const isEnd = (l: RFLink, mhz: number) =>
    l.role === span.role && isPoint(l) && l.freqMHz![0] === mhz;
  const [lo, hi] = span.freqMHz;
  if (![lo, hi].every((mhz) => rf.some((l) => isEnd(l, mhz)))) return rf;
  return rf.filter((l) => !isEnd(l, lo) && !isEnd(l, hi));
}

export function mergeLinks(existing: RFLink[], incoming: RFLink[]): RFLink[] {
  let rf = existing.map((link) => ({ ...link }));
  for (const link of incoming) {
    rf = withoutEnds(rf, link);
    // A single frequency inside a span is not that span: taking it for the same link lost the span.
    const spans = !!link.freqMHz && !isPoint(link);
    const hit = rf.find((r) => sameRfLink(r, link) && !(spans && isPoint(r)));
    if (!hit) {
      rf.push(link);
      continue;
    }
    if (!hit.freqMHz && link.freqMHz) hit.freqMHz = link.freqMHz;
    if (!hit.ieeeBands?.length && link.ieeeBands?.length) hit.ieeeBands = link.ieeeBands;
    if (!hit.natoBands?.length && link.natoBands?.length) hit.natoBands = link.natoBands;
    if (!hit.protocols?.length && link.protocols?.length) hit.protocols = link.protocols;
    if (link.isFiberOptic) hit.isFiberOptic = true;
  }
  return rf;
}

/**
 * A measured attribute (range, endurance, weight...) whose value carries no figure at all -
 * "несколько недель", "several hours" - has nothing for consensus to compare, and the unit the
 * attribute is measured in would be shown next to words. The sentence stays in the post.
 */
function isUnmeasurable(spec: ExtractedSpec): boolean {
  if (typeof spec.value !== "string" || /\d/.test(spec.value)) return false;
  return canonicalUnitForSemantic(semanticKeyFor(spec.key, spec.label)) !== undefined;
}

function normalizeSpec(spec: ExtractedSpec): ExtractedSpec {
  const semantic = semanticKeyFor(spec.key, spec.label);
  const moneySource =
    semantic === "cost.unit"
      ? typeof spec.value === "string"
        ? spec.value
        : (spec.evidence ?? spec.raw ?? "")
      : undefined;
  const money = moneySource ? parseMoney(moneySource) : undefined;
  const moneyRange =
    semantic === "cost.unit" && typeof spec.value === "string"
      ? parseMoneyRange(spec.value)
      : undefined;
  // A date is a value, not a measurement: the catalogue keeps dates as ISO days, so a source
  // that writes "12 жовтня 2025 року" is read back as 2025-10-12 and the source's wording
  // stays in `raw`.
  const day = typeof spec.value === "string" ? normalizeDate(spec.value) : undefined;
  const targetUnit = canonicalUnitForSemantic(semantic);
  const ctx = { semantic };
  let measured =
    typeof spec.value === "string"
      ? (normalizeQuantityLoose(spec.value, ctx) ??
        (spec.unit ? normalizeQuantityLoose(`${spec.value} ${spec.unit}`, ctx) : undefined))
      : spec.unit
        ? normalizeQuantityLoose(`${spec.value} ${spec.unit}`, ctx)
        : undefined;
  if (measured && targetUnit) measured = rebaseQuantity(measured, targetUnit);
  const source = sourceUnitFor({
    value: spec.value,
    unit: spec.unit,
    evidence: spec.evidence,
    raw: typeof spec.value === "string" ? spec.value : spec.raw,
  });
  return {
    ...spec,
    semantic,
    ...(day ? { value: day } : {}),
    ...(targetUnit
      ? { canonicalUnit: targetUnit }
      : money?.currency
        ? { canonicalUnit: money.currency }
        : {}),
    ...(typeof spec.value === "string" ? { raw: spec.value } : {}),
    ...(measured ? { normalized: measured } : {}),
    ...(money ? { money } : {}),
    ...(moneyRange ? { moneyRange } : {}),
    ...(source.unit ? { sourceUnit: source.unit } : {}),
    sourceUnitBasis: source.basis,
  };
}

function classify(
  raw: string | undefined,
  taxonomy: string,
  terms: readonly TaxonomyTerm[],
): { id?: string; unknown?: UnknownTerm } {
  const text = raw?.trim() ?? "";
  if (!text) return {};
  const hit = resolveTerm(text, taxonomy, terms);
  if (hit.canonicalId) return { id: hit.canonicalId };
  // "Unknown (likely electric)" resolved above; what is left that names no power plant is no term.
  if (notStated(text)) return {};
  if (taxonomy === "propulsion") return { unknown: { taxonomy, rawTerm: text } };
  if (hit.ambiguous) return { unknown: { taxonomy, rawTerm: text } };
  return {};
}

/**
 * Pure projection of an extraction. A second call deep-equals the first.
 * Unknown propulsion strings are returned to the caller; nothing is persisted here.
 */
export function normalizeExtraction(
  extraction: Extraction,
  terms: readonly TaxonomyTerm[] = SEEDED_TERMS,
): NormalizedExtraction {
  const propulsion = classify(extraction.propulsion, "propulsion", terms);
  const installation = classify(extraction.installation, "installation", terms);
  const unknowns = [propulsion.unknown, installation.unknown].filter((u): u is UnknownTerm => !!u);
  const rf = extraction.rfBands.map((band) => normalizeRF(band));
  return {
    extraction: {
      ...extraction,
      specs: extraction.specs.filter((s) => !isUnmeasurable(s)).map(normalizeSpec),
      rf,
      ...(propulsion.id ? { propulsionId: propulsion.id } : {}),
      ...(installation.id ? { installationId: installation.id } : {}),
    },
    unknowns,
  };
}
