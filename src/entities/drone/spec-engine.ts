import type {
  ClaimLineage,
  Drone,
  ExtractedSpec,
  SpecAttribute,
  SpecClaim,
} from "@/entities/drone/types";
import { consensus, figureSpan, type FigureSpan } from "@/entities/drone/consensus";
import { canonicalUnitForSemantic, semanticKeyFor } from "@/entities/normalization/semantic";
import { isActivitySpec, toActivity, withActivity } from "./activity";
import type { ClaimProcessingV1 } from "../dispatch/processing-lineage";

export interface SpecSourceRef {
  sourceId?: string;
  /** When the post was published: an activity figure's month without a year is placed by it. */
  publishedAt?: string;
  extractionConfidence?: number;
  evidence?: string;
  extractionEngine?: string;
  model?: string;
  lineage?: ClaimLineage;
  processingLineage?: Omit<
    ClaimProcessingV1,
    "claimId" | "droneId" | "specKey" | "extractedKey" | "semantic"
  >;
}

export function attributeSemantic(spec: { key: string; label: string; semantic?: string }): string {
  // A stored semantic equal to the raw key was never resolved (written before the key had a
  // rule), so it is read again: otherwise "maxSpeed" stays apart from "max_speed" for good.
  return spec.semantic && spec.semantic !== spec.key
    ? spec.semantic
    : semanticKeyFor(spec.key, spec.label);
}

/**
 * Whether two attributes are one. Sharing a semantic is required but not enough when both got
 * it from their labels alone: a label rule is a guess, and two guesses agreeing once folded
 * "antenna elements (current)", "(planned)" and "(2027)" into one disputed figure. A merge
 * needs the same key, or a key that names the semantic by itself ("max_speed" is speed.max with
 * no label at all), so a row the label explains ("speed", "Maximum speed") still joins it.
 */
export function sameAttribute(
  a: { key: string; label: string; semantic?: string; scope?: string },
  b: { key: string; label: string; semantic?: string; scope?: string },
): boolean {
  // A scoped row ("low altitude") is a narrower figure than the plain measurement.
  if ((a.scope ?? "") !== (b.scope ?? "")) return false;
  const semantic = attributeSemantic(a);
  if (semantic !== attributeSemantic(b)) return false;
  return (
    a.key === b.key || semanticKeyFor(a.key) === semantic || semanticKeyFor(b.key) === semantic
  );
}

/**
 * Attributes that measure the same thing become one, keeping the first row's key, label and
 * unit and every claim from all of them. Heals records that grew a second row before their
 * keys were understood as the same attribute.
 */
export function regroup(specs: SpecAttribute[]): SpecAttribute[] {
  const out: SpecAttribute[] = [];
  for (const s of specs) {
    const semantic = attributeSemantic(s);
    const hit = out.find((o) => sameAttribute(o, s));
    if (hit) {
      hit.claims.push(...s.claims);
      continue;
    }
    const canonicalUnit = s.canonicalUnit ?? canonicalUnitForSemantic(semantic);
    out.push({
      ...s,
      semantic,
      ...(canonicalUnit ? { canonicalUnit } : {}),
      claims: [...s.claims],
    });
  }
  return out;
}

function claimFor(
  spec: ExtractedSpec,
  source: string,
  date: string,
  ref?: SpecSourceRef,
): SpecClaim {
  const evidence = spec.evidence ?? ref?.evidence;
  return {
    id: crypto.randomUUID(),
    value: spec.value,
    source,
    date,
    ...(spec.raw ? { raw: spec.raw } : {}),
    ...(spec.normalized
      ? { normalized: spec.normalized, normalizationConfidence: spec.normalized.confidence }
      : {}),
    ...(spec.sourceUnit ? { sourceUnit: spec.sourceUnit } : {}),
    ...(spec.sourceUnitBasis ? { sourceUnitBasis: spec.sourceUnitBasis } : {}),
    ...(ref?.sourceId ? { sourceId: ref.sourceId } : {}),
    ...(ref?.publishedAt ? { publishedAt: ref.publishedAt } : {}),
    ...(evidence ? { evidence } : {}),
    ...(spec.contextAnchor ? { contextAnchor: spec.contextAnchor } : {}),
    ...(ref?.extractionConfidence !== undefined
      ? { extractionConfidence: ref.extractionConfidence }
      : {}),
    ...(ref?.extractionEngine ? { extractionEngine: ref.extractionEngine } : {}),
    ...(ref?.model ? { model: ref.model } : {}),
    ...(spec.producer
      ? { producer: spec.producer }
      : spec.provenance === "heuristic"
        ? { producer: null }
        : {}),
    ...lineageFor(spec, ref),
  };
}

/**
 * The claim's lineage: the ref's lineage plus the generated rules that shaped this spec. Omitted
 * entirely when empty, so a claim without lineage stays "unknown" rather than an empty record.
 */
function lineageFor(spec: ExtractedSpec, ref?: SpecSourceRef): { lineage?: ClaimLineage } {
  const ruleIds = [...new Set([...(ref?.lineage?.ruleIds ?? []), ...(spec.ruleIds ?? [])])];
  const lineage: ClaimLineage = { ...ref?.lineage };
  if (ruleIds.length) lineage.ruleIds = ruleIds;
  else delete lineage.ruleIds;
  return Object.keys(lineage).length ? { lineage } : {};
}

/** Merge extracted key-values. Attributes that measure the same thing share a semantic id; the first key and label stay. */
export function mergeSpecs(
  drone: Drone,
  specs: ExtractedSpec[],
  source: string,
  ref?: SpecSourceRef,
): Drone {
  const date = new Date().toISOString();
  // Activity figures ("launched 2,800 in August") are not properties: they leave the specs here,
  // where every ingest path merges, and become the entry's activity series (activity.ts).
  const activity = specs.flatMap((e) => {
    const r = toActivity(e, {
      source,
      date,
      ...(ref?.sourceId ? { sourceId: ref.sourceId } : {}),
      ...(ref?.publishedAt ? { publishedAt: ref.publishedAt } : {}),
      ...(ref?.extractionEngine ? { extractionEngine: ref.extractionEngine } : {}),
      ...(ref?.model ? { model: ref.model } : {}),
    });
    return r ? [r] : [];
  });
  if (activity.length) specs = specs.filter((e) => !isActivitySpec(e));
  const next = regroup(drone.specs);
  // Signatures of claims added in this batch, so two specs from the same extraction that
  // restate the same figure in the same words are recorded once. Claims already on the drone
  // from earlier sources are intentionally not part of the key - different sources stating the
  // same figure are separate evidence.
  const added = new Set<string>();
  for (const e of specs) {
    const semantic = attributeSemantic(e);
    const hit = next.find((s) => sameAttribute(s, e));
    const claim = claimFor(e, source, date, ref);
    const sig = `${semantic}|${String(claim.value)}|${claim.evidence ?? ""}`;
    if (added.has(sig)) continue;
    added.add(sig);
    if (ref?.processingLineage && claim.id) {
      claim.processingLineage = {
        ...ref.processingLineage,
        claimId: claim.id,
        droneId: drone.id,
        specKey: hit?.key ?? e.key,
        extractedKey: e.key,
        semantic,
      };
    }
    if (hit) {
      if (!hit.semantic) hit.semantic = semantic;
      if (!hit.canonicalUnit && e.normalized?.canonicalUnit)
        hit.canonicalUnit = e.normalized.canonicalUnit;
      hit.claims.push(claim);
    } else {
      const canonicalUnit = e.normalized?.canonicalUnit ?? canonicalUnitForSemantic(semantic);
      next.push({
        key: e.key,
        label: e.label,
        semantic,
        ...(e.unit ? { unit: e.unit } : canonicalUnit ? { unit: canonicalUnit } : {}),
        ...(canonicalUnit ? { canonicalUnit } : {}),
        discoveredBy: "ai",
        claims: [claim],
      });
    }
  }
  return {
    ...drone,
    specs: next,
    ...(activity.length ? { activity: withActivity(drone.activity, activity) } : {}),
    updatedAt: date,
  };
}

export interface SpecKeySummary {
  key: string;
  label: string;
  count: number;
  discoveredBy: SpecAttribute["discoveredBy"];
  /** From the lowest system's figure to the highest; undefined when the values are not figures. */
  span?: FigureSpan;
  /** The span in words, or what a text attribute holds instead. */
  value: string;
  /** Distinct sources that stated a value for this attribute. */
  sources: number;
  /** Dominant source (most claims), for grouping/provenance. */
  source: string;
}

const spanWords = ({ text }: FigureSpan) =>
  text.min === text.max ? text.min : `${text.min} to ${text.max}`;

/** A text attribute has no span: the one value its systems share, or how many there are. */
function textValues(
  spec: Omit<SpecAttribute, "claims">,
  perSystem: readonly SpecClaim[][],
): string {
  const values = new Set(perSystem.map((claims) => consensus({ ...spec, claims }).display));
  return values.size === 1 ? [...values][0]! : `${values.size} different values`;
}

export function allSpecKeys(drones: Drone[]): SpecKeySummary[] {
  // Each system's claims are kept apart: a consensus over all of them pooled is one system's
  // figure at best, and says nothing about how the attribute varies.
  const m = new Map<
    string,
    {
      label: string;
      count: number;
      discoveredBy: SpecAttribute["discoveredBy"];
      perSystem: SpecClaim[][];
      unit?: string;
      semantic?: string;
    }
  >();
  drones.forEach((d) =>
    d.specs.forEach((s) => {
      const cur = m.get(s.key);
      if (cur) {
        cur.count += 1;
        cur.perSystem.push(s.claims);
        if (cur.discoveredBy !== "seed" && s.discoveredBy === "seed") cur.discoveredBy = "seed";
      } else {
        m.set(s.key, {
          label: s.label,
          count: 1,
          discoveredBy: s.discoveredBy,
          perSystem: [s.claims],
          ...(s.unit ? { unit: s.unit } : {}),
          ...(s.semantic ? { semantic: s.semantic } : {}),
        });
      }
    }),
  );
  return [...m.entries()].map(([key, v]) => {
    const claims = v.perSystem.flat();
    const spec: Omit<SpecAttribute, "claims"> = {
      key,
      label: v.label,
      discoveredBy: v.discoveredBy,
      ...(v.unit ? { unit: v.unit } : {}),
      ...(v.semantic ? { semantic: v.semantic } : {}),
    };
    const span = figureSpan(spec, v.perSystem);
    const srcCounts = new Map<string, number>();
    for (const cl of claims) srcCounts.set(cl.source, (srcCounts.get(cl.source) ?? 0) + 1);
    const dominant = [...srcCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "—";
    return {
      key,
      label: v.label,
      count: v.count,
      discoveredBy: v.discoveredBy,
      ...(span ? { span } : {}),
      value: span ? spanWords(span) : textValues(spec, v.perSystem),
      sources: consensus({ ...spec, claims }).sources,
      source: dominant,
    };
  });
}
