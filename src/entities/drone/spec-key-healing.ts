import { canonicalUnitForSemantic, semanticKeyFor } from "@/entities/normalization/semantic";
import { attributeSemantic } from "./spec-engine";
import type { Drone, SpecAttribute, SpecKeyAuto } from "./types";

/**
 * Healing the long tail of spec keys. The rules in normalization/semantic.ts fold the common keys
 * onto one measurement ("range", "max_range", "range_max" are all range.max). A key no rule knows
 * keeps its own name, and the same measurement then lives under several keys across entries.
 *
 * A key is mapped onto an existing measurement when it is a spelling variant of a key the rules
 * already understand: the same words in another order or form ("range_max" for "max_range",
 * "calibre" for "caliber", "maxSpeed" for "speed_max"), and its claims agree with that
 * measurement's unit. A key that adds a qualifier ("engagement_range_low_altitude") is not a
 * variant: folding it in would put different figures into one disputed value, which is how
 * "(current)", "(planned)" and "(2027)" once merged. Those wait for a qualifier on the claim.
 *
 * Pure. The mapping is written on the spec row (`semantic`, with the `semanticAuto` marker that
 * says what it rested on), never on the claim, so taking it back restores the key exactly.
 */

/** Claims a key must have, so a single stray figure never decides a mapping. */
export const MIN_KEY_CLAIMS = 2;

/** Words that mean the same in a key. */
const SYNONYM: Record<string, string> = {
  maximum: "max",
  minimum: "min",
  calibre: "caliber",
  altitudes: "altitude",
  maxi: "max",
  mtow: "mtow",
};

/** Unit words a key sometimes ends in; the key names the quantity, not how it was written. */
const UNIT_TAIL = new Set(["km", "m", "kmh", "kg", "min", "w", "l", "h"]);

/** The words of a key, camelCase and snake_case alike, in their canonical form. */
export function keyWords(key: string): string[] {
  const words = key
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(
      (w) =>
        SYNONYM[w] ?? (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w),
    );
  while (words.length > 1 && UNIT_TAIL.has(words[words.length - 1]!)) words.pop();
  return words;
}

/** Order-free identity of a key: its canonical words, sorted. */
export const keySignature = (key: string): string => [...keyWords(key)].sort().join(" ");

/** What the rules make of the key alone: a label is a guess, and a signature is built on keys. */
const ruleSemantic = (key: string) => semanticKeyFor(key);
const mappedByRules = (spec: SpecAttribute) => ruleSemantic(spec.key) !== spec.key;
/** A count is read from wording ("number of engines"); a key that merely names the noun is not one. */
const isCount = (semantic: string) => semantic.endsWith(".count");

/** The measurement each signature stands for, from the keys the rules already map. */
export function knownSignatures(
  drones: readonly Drone[],
): Map<string, { semantic: string; key: string }> {
  const out = new Map<string, { semantic: string; key: string }>();
  const clash = new Set<string>();
  for (const d of drones)
    for (const s of d.specs) {
      if (s.semanticAuto || !mappedByRules(s)) continue;
      const sig = keySignature(s.key);
      const semantic = ruleSemantic(s.key);
      // One word names too many things ("power", "engine"): a variant needs at least two.
      if (isCount(semantic) || keyWords(s.key).length < 2) continue;
      const have = out.get(sig);
      if (have && have.semantic !== semantic) clash.add(sig);
      else if (!have) out.set(sig, { semantic, key: s.key });
    }
  for (const sig of clash) out.delete(sig);
  return out;
}

export interface KeyMappingSupport {
  claims: number;
  entries: number;
  /** The key the rules already map that this one is a variant of. */
  variantOf: string;
  /** Claims whose parsed unit is not the measurement's. */
  unitMisfits: number;
}

export interface KeyMappingCandidate {
  key: string;
  semantic: string;
  support: KeyMappingSupport;
  pass: boolean;
  reasons: string[];
}

/** Every unmapped key that is a variant of a known one, with the gate's verdict on it. */
export function keyMappingCandidates(drones: readonly Drone[]): KeyMappingCandidate[] {
  const known = knownSignatures(drones);
  const byKey = new Map<string, SpecAttribute[]>();
  const entries = new Map<string, Set<string>>();
  for (const d of drones)
    for (const s of d.specs) {
      if (s.semanticAuto || (s.semantic !== undefined && s.semantic !== s.key)) continue;
      if (mappedByRules(s)) continue;
      byKey.set(s.key, [...(byKey.get(s.key) ?? []), s]);
      entries.set(s.key, (entries.get(s.key) ?? new Set()).add(d.id));
    }
  const out: KeyMappingCandidate[] = [];
  for (const [key, rows] of byKey) {
    const hit = known.get(keySignature(key));
    if (!hit) continue;
    const claims = rows.flatMap((r) => r.claims);
    const unit = canonicalUnitForSemantic(hit.semantic);
    const unitMisfits = claims.filter((c) => {
      const u = c.normalized?.canonicalUnit;
      return unit ? u !== undefined && u !== unit : u !== undefined;
    }).length;
    const support = {
      claims: claims.length,
      entries: entries.get(key)?.size ?? 0,
      variantOf: hit.key,
      unitMisfits,
    };
    const reasons: string[] = [];
    if (support.claims < MIN_KEY_CLAIMS) reasons.push(`${support.claims}/${MIN_KEY_CLAIMS} claims`);
    if (unitMisfits > 0)
      reasons.push(`${unitMisfits} claim(s) in another unit than ${hit.semantic}`);
    out.push({ key, semantic: hit.semantic, support, pass: reasons.length === 0, reasons });
  }
  return out;
}

/**
 * Map a key onto a measurement on one entry. The rows stay as they are, so taking the mapping back
 * restores them exactly; consensus reads the measurement, and the existing `regroup` folds rows of
 * one measurement whenever the entry is next rewritten by the pipeline.
 */
export function applyKeyMapping(
  drone: Drone,
  key: string,
  semantic: string,
  auto: SpecKeyAuto,
): Drone | undefined {
  const rows = drone.specs.filter(
    (s) => s.key === key && !s.semanticAuto && (s.semantic === undefined || s.semantic === s.key),
  );
  if (!rows.length) return undefined;
  const specs = drone.specs.map((s) =>
    rows.includes(s) ? { ...s, semantic, semanticAuto: auto } : s,
  );
  return { ...drone, specs, updatedAt: drone.updatedAt };
}

/** Take a mapping back on one entry: the key stands on its own again. */
export function revokeKeyMapping(drone: Drone, key: string): Drone | undefined {
  if (!drone.specs.some((s) => s.key === key && s.semanticAuto)) return undefined;
  const specs = drone.specs.map((s) => {
    if (s.key !== key || !s.semanticAuto) return s;
    const { semantic: _s, semanticAuto: _a, ...rest } = s;
    void _s;
    void _a;
    return rest;
  });
  return { ...drone, specs, updatedAt: drone.updatedAt };
}

/** Distinct measurements and the keys folded into each, for the Specs page. */
export interface SemanticGroup {
  semantic: string;
  keys: { key: string; rows: number; claims: number; auto: boolean }[];
  claims: number;
}

export function semanticGroups(drones: readonly Drone[]): SemanticGroup[] {
  const by = new Map<string, Map<string, { rows: number; claims: number; auto: boolean }>>();
  for (const d of drones)
    for (const s of d.specs) {
      const semantic = attributeSemantic(s);
      const keys = by.get(semantic) ?? new Map();
      const k = keys.get(s.key) ?? { rows: 0, claims: 0, auto: false };
      k.rows++;
      k.claims += s.claims.length;
      k.auto ||= Boolean(s.semanticAuto);
      keys.set(s.key, k);
      by.set(semantic, keys);
    }
  return [...by.entries()]
    .map(([semantic, keys]) => ({
      semantic,
      keys: [...keys.entries()]
        .map(([key, v]) => ({ key, ...v }))
        .sort((a, b) => b.claims - a.claims),
      claims: [...keys.values()].reduce((n, k) => n + k.claims, 0),
    }))
    .filter((g) => g.keys.length > 1)
    .sort((a, b) => b.claims - a.claims);
}

/** Keys the system mapped whose claims no longer fit the measurement's unit, to be taken back. */
export function failingKeyMappings(
  drones: readonly Drone[],
): { key: string; semantic: string; unitMisfits: number }[] {
  const by = new Map<string, { semantic: string; claims: SpecAttribute["claims"] }>();
  for (const d of drones)
    for (const s of d.specs) {
      if (!s.semanticAuto || !s.semantic) continue;
      const have = by.get(s.key) ?? { semantic: s.semantic, claims: [] };
      have.claims.push(...s.claims);
      by.set(s.key, have);
    }
  const out: { key: string; semantic: string; unitMisfits: number }[] = [];
  for (const [key, { semantic, claims }] of by) {
    const unit = canonicalUnitForSemantic(semantic);
    const unitMisfits = claims.filter((c) => {
      const u = c.normalized?.canonicalUnit;
      return unit ? u !== undefined && u !== unit : u !== undefined;
    }).length;
    if (unitMisfits > 0) out.push({ key, semantic, unitMisfits });
  }
  return out;
}
