import { canonicalUnitForSemantic, semanticKeyFor } from "@/entities/normalization/semantic";
import { reapplyCheck, withdrawal, type WithdrawalHistory } from "./reapply";
import { attributeSemantic } from "./spec-engine";
import type { Drone, SpecAttribute, SpecKeyAuto } from "./types";

/** How far back an analyst's undo of a key mapping brakes the spec-key loops. */
export const VETO_WINDOW_MS = 30 * 86_400_000;
/** Undos within the window at which the loops are held to one mapping a run. */
export const VETO_BRAKE = 3;

/**
 * Keys an analyst took a mapping back from within the window. An undo writes no ledger event, so
 * the loop cap, which reads the ledger, cannot see it; this is the analyst's brake beside it. A
 * window and not a lifetime count: a count that never shrinks kept the loops paused for good once
 * they had a bad week. The vetoed key itself is never mapped again (unmappedKeyRows). An undo
 * whose time cannot be read is not counted, so it cannot hold the loops back for ever.
 */
export function recentKeyVetoes(drones: readonly Drone[], now: Date): number {
  const keys = new Set<string>();
  for (const d of drones)
    for (const s of d.specs) {
      const at = s.keyVeto ? Date.parse(s.keyVeto.at) : Number.NaN;
      if (Number.isFinite(at) && now.getTime() - at <= VETO_WINDOW_MS) keys.add(s.key);
    }
  return keys.size;
}

/**
 * What the spec-key loops may map this run: the loop cap read from their own ledger (it pauses
 * them when their mappings keep being withdrawn and restarts them at one a week later), held at one
 * while analysts have recently taken several mappings back.
 */
export function specKeyCap(
  loop: { cap: number; reason: string },
  vetoes: number,
): { cap: number; reason: string } {
  if (loop.cap > 1 && vetoes >= VETO_BRAKE)
    return { cap: 1, reason: `${vetoes} mappings taken back by an analyst in 30 days; held at 1` };
  return loop;
}

/**
 * Spec keys worth offering the extractor so it files a figure under an existing one instead of
 * minting a spelling variant: one key per measurement (its most used spelling), for the
 * measurements on the most entries. A measurement on fewer than three entries is not offered;
 * nothing is learned from a single use. Scoped rows are left out, they are narrower figures.
 */
export function preferredKeys(drones: readonly Drone[], limit = 40): string[] {
  const by = new Map<string, { ids: Set<string>; keys: Map<string, Set<string>> }>();
  for (const d of drones)
    for (const s of d.specs) {
      if (s.scope) continue;
      const semantic = attributeSemantic(s);
      const have = by.get(semantic) ?? { ids: new Set<string>(), keys: new Map() };
      have.ids.add(d.id);
      have.keys.set(s.key, (have.keys.get(s.key) ?? new Set<string>()).add(d.id));
      by.set(semantic, have);
    }
  return [...by.values()]
    .filter((v) => v.ids.size >= 3)
    .sort((x, y) => y.ids.size - x.ids.size)
    .slice(0, limit)
    .map(
      (v) =>
        [...v.keys.entries()].sort(
          (x, y) => y[1].size - x[1].size || x[0].localeCompare(y[0]),
        )[0]![0],
    );
}

/**
 * Healing the long tail of spec keys. The rules in normalization/semantic.ts fold the common keys
 * onto one measurement ("range", "max_range", "range_max" are all range.max). A key no rule knows
 * keeps its own name, and the same measurement then lives under several keys across entries.
 *
 * A key is mapped onto an existing measurement when it is a spelling variant of a key the rules
 * already understand: the same words in another order or form ("range_max" for "max_range",
 * "calibre" for "caliber", "maxSpeed" for "speed_max"), and its claims agree with that
 * measurement's unit. A key that adds words ("engagement_range_low_altitude") maps with those
 * words as the row's `scope`: it stays a separate figure, so "(current)", "(planned)" and "(2027)"
 * never fold into one disputed value again.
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
const TIME_WORDS = new Set([
  "endurance",
  "time",
  "duration",
  "loiter",
  "flight",
  "runtime",
  "battery",
]);
const UNIT_TAIL = new Set(["km", "m", "kmh", "kg", "min", "w", "l", "h"]);

const canonWord = (w: string): string =>
  SYNONYM[w] ?? (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/** The canonical words of a piece of prose, for matching a quote against a measurement's words. */
export function textWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
      .map(canonWord),
  );
}

/** The words of a key, camelCase and snake_case alike, in their canonical form. */
export function keyWords(key: string): string[] {
  const words = key
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(canonWord);
  // "max takeoff" is one word, the one the rules use for the measurement.
  for (let i = 0; i + 1 < words.length; i++)
    if (words[i] === "max" && words[i + 1] === "takeoff") words.splice(i, 2, "mtow");
  // A trailing "min" is minutes only after a time word; in "target_altitude_min" it is "minimum".
  const timeWord = words.slice(0, -1).some((w) => TIME_WORDS.has(w));
  while (words.length > 1) {
    const last = words[words.length - 1]!;
    if (!UNIT_TAIL.has(last) || (last === "min" && !timeWord)) break;
    words.pop();
  }
  return words;
}

/** Order-free identity of a key: its canonical words, sorted. */
export const keySignature = (key: string): string => [...keyWords(key)].sort().join(" ");

/** What the rules make of the key alone: a label is a guess, and a signature is built on keys. */
const ruleSemantic = (key: string) => semanticKeyFor(key);
const mappedByRules = (spec: SpecAttribute) => ruleSemantic(spec.key) !== spec.key;
/** A count is read from wording ("number of engines"); a key that merely names the noun is not one. */
const isCount = (semantic: string) => semantic.endsWith(".count");

/** A key the rules already map: its words, and the measurement they stand for. */
interface KnownBase {
  semantic: string;
  key: string;
  words: string[];
}

/**
 * The measurements the rules already name, by the sorted words of the key that names them. A
 * signature two measurements claim is dropped. A one-word key ("range", "power") is kept only
 * when its measurement has a unit to check claims against, and only as a base for a scope.
 */
function knownBases(drones: readonly Drone[]): Map<string, KnownBase> {
  const out = new Map<string, KnownBase>();
  const clash = new Set<string>();
  for (const d of drones)
    for (const s of d.specs) {
      if (s.semanticAuto || !mappedByRules(s)) continue;
      const semantic = ruleSemantic(s.key);
      if (isCount(semantic)) continue;
      const words = keyWords(s.key);
      if (words.length < 2 && !canonicalUnitForSemantic(semantic)) continue;
      const sig = keySignature(s.key);
      const have = out.get(sig);
      if (have && have.semantic !== semantic) clash.add(sig);
      else if (!have) out.set(sig, { semantic, key: s.key, words });
    }
  for (const sig of clash) out.delete(sig);
  return out;
}

/** The measurement each signature stands for, from the keys the rules already map. */
export function knownSignatures(
  drones: readonly Drone[],
): Map<string, { semantic: string; key: string }> {
  const out = new Map<string, { semantic: string; key: string }>();
  for (const [sig, b] of knownBases(drones))
    // One word names too many things ("power", "engine"): a plain variant needs at least two.
    if (b.words.length >= 2) out.set(sig, { semantic: b.semantic, key: b.key });
  return out;
}

export interface KeyMappingSupport {
  claims: number;
  entries: number;
  /** The key the rules already map that this one is a variant of. */
  variantOf: string;
  /** Claims whose parsed unit is not the measurement's. */
  unitMisfits: number;
  /** What the key adds to the measurement ("low altitude"); absent for a plain variant. */
  scope?: string;
}

export interface KeyMappingCandidate {
  key: string;
  semantic: string;
  scope?: string;
  support: KeyMappingSupport;
  pass: boolean;
  reasons: string[];
}

interface KeyMatch {
  semantic: string;
  variantOf: string;
  scope?: string;
}

/**
 * What a key stands for, from its words alone: the same words as a known key (a variant), or a
 * known key's words plus others (a scoped variant). The longest base wins; two measurements
 * equally close mean no match.
 */
function matchKey(key: string, bases: ReadonlyMap<string, KnownBase>): KeyMatch | undefined {
  const words = keyWords(key);
  const exact = bases.get(keySignature(key));
  if (exact && exact.words.length >= 2) return { semantic: exact.semantic, variantOf: exact.key };
  let best: KnownBase[] = [];
  for (const b of bases.values()) {
    // One word ("weight", "altitude") names too many things: "charge_mass" is not a system's weight.
    if (b.words.length < 2) continue;
    if (!b.words.every((w) => words.includes(w))) continue;
    if (!best.length || b.words.length > best[0]!.words.length) best = [b];
    else if (b.words.length === best[0]!.words.length) best.push(b);
  }
  if (best.length !== 1) return undefined;
  const base = best[0]!;
  const rest = words.filter((w) => !base.words.includes(w));
  if (!rest.length) return undefined;
  if (opposesDirection(base.semantic, rest)) return undefined;
  return { semantic: base.semantic, variantOf: base.key, scope: rest.join(" ") };
}

/** A key that says "min" is not the maximum of a measurement, and the other way round. */
function opposesDirection(semantic: string, words: readonly string[]): boolean {
  return (
    (semantic.endsWith(".max") && words.includes("min")) ||
    (semantic.endsWith(".min") && words.includes("max"))
  );
}

const unitMisfitCount = (semantic: string, claims: readonly SpecAttribute["claims"][number][]) => {
  const unit = canonicalUnitForSemantic(semantic);
  return claims.filter((c) => {
    const u = c.normalized?.canonicalUnit;
    return unit ? u !== undefined && u !== unit : u !== undefined;
  }).length;
};

/** The rows of every key nothing maps yet (no rule, no system mapping), and the entries using it. */
export function unmappedKeyRows(drones: readonly Drone[]): {
  byKey: Map<string, SpecAttribute[]>;
  entries: Map<string, Set<string>>;
} {
  const byKey = new Map<string, SpecAttribute[]>();
  const entries = new Map<string, Set<string>>();
  const vetoed = vetoedKeys(drones);
  for (const d of drones)
    for (const s of d.specs) {
      if (vetoed.has(s.key)) continue;
      if (s.semanticAuto || (s.semantic !== undefined && s.semantic !== s.key)) continue;
      if (mappedByRules(s)) continue;
      byKey.set(s.key, [...(byKey.get(s.key) ?? []), s]);
      entries.set(s.key, (entries.get(s.key) ?? new Set()).add(d.id));
    }
  return { byKey, entries };
}

/** Keys an analyst took a mapping back from: no loop maps them again. */
export function vetoedKeys(drones: readonly Drone[]): Set<string> {
  const out = new Set<string>();
  for (const d of drones) for (const s of d.specs) if (s.keyVeto) out.add(s.key);
  return out;
}

/**
 * An analyst's undo of a mapping the system made: the key stands on its own again, as before the
 * mapping, and carries the veto so it is not mapped again. Undefined when the entry holds no
 * system mapping of the key.
 */
export function vetoKeyMapping(drone: Drone, key: string, at: string): Drone | undefined {
  if (!drone.specs.some((s) => s.key === key && s.semanticAuto)) return undefined;
  const specs = drone.specs.map((s) => {
    if (s.key !== key || !s.semanticAuto) return s;
    const { semantic, semanticAuto: _a, scope: _c, ...rest } = s;
    void _a;
    void _c;
    return { ...rest, keyVeto: { at, semantic: semantic ?? "" } };
  });
  return { ...drone, specs, updatedAt: drone.updatedAt };
}

/** The measurements the rules name, each with the words of the keys that name it. */
export function measurementVocabulary(drones: readonly Drone[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const b of knownBases(drones).values()) {
    const set = out.get(b.semantic) ?? new Set<string>();
    for (const w of b.words) set.add(w);
    out.set(b.semantic, set);
  }
  return out;
}

/**
 * Whether a model's reading of a key holds, from the data alone: the claims carry the
 * measurement's unit (none in another unit, at least the minimum in it), and the measurement is
 * named in the key or in the quotes of at least the minimum number of claims. Run again on every
 * pass, so a mapping the model proposed is taken back when the data stops saying so.
 */
export function modelMappingFit(
  key: string,
  semantic: string,
  claims: readonly SpecAttribute["claims"][number][],
  vocabulary: ReadonlyMap<string, ReadonlySet<string>>,
): { fits: boolean; reasons: string[]; scope?: string } {
  const reasons: string[] = [];
  const words = vocabulary.get(semantic);
  const unit = canonicalUnitForSemantic(semantic);
  if (!words) return { fits: false, reasons: [`${semantic} is not a measurement the rules name`] };
  if (isCount(semantic))
    return { fits: false, reasons: ["a count is read from wording, not mapped"] };
  if (!unit) reasons.push(`${semantic} has no unit to check the claims against`);
  const misfits = unitMisfitCount(semantic, claims);
  if (misfits > 0) reasons.push(`${misfits} claim(s) in another unit than ${semantic}`);
  const agreeing = claims.filter((c) => c.normalized?.canonicalUnit === unit).length;
  if (agreeing < MIN_KEY_CLAIMS) reasons.push(`${agreeing}/${MIN_KEY_CLAIMS} claims with the unit`);
  // Words every sibling measurement shares ("range" in range.max and range.detection) do not say
  // which one it is: the key or the quotes must carry a word that tells it from its siblings.
  const family = semantic.split(".")[0]!;
  const siblings = [...vocabulary].filter(([k]) => k !== semantic && k.split(".")[0] === family);
  const telling = new Set(
    [...words].filter((w) => !siblings.length || !siblings.every(([, v]) => v.has(w))),
  );
  const distinct = telling.size ? telling : words;
  const keyW = keyWords(key);
  if (opposesDirection(semantic, keyW))
    reasons.push(`the key says the opposite direction of ${semantic}`);
  const inKey = keyW.some((w) => distinct.has(w));
  const named = inKey
    ? claims.length
    : claims.filter((c) => [...textWords(c.evidence ?? "")].some((w) => distinct.has(w))).length;
  if (named < MIN_KEY_CLAIMS)
    reasons.push(`the measurement is named in ${named}/${MIN_KEY_CLAIMS} claims`);
  // Whatever the key adds beyond the measurement's own words stays a scope, never folded in.
  const rest = keyWords(key).filter((w) => !words.has(w));
  return {
    fits: reasons.length === 0,
    reasons,
    ...(rest.length ? { scope: rest.join(" ") } : {}),
  };
}

/** What a mapping event of the ledger says, as far as the re-apply rule reads it. */
export interface KeyMappingEvent {
  action: string;
  targetId: string;
  at: string;
  actor?: string;
  before?: unknown;
}

/**
 * Whether a mapping was taken back because of what the data said about the key. Two kinds were not:
 * the breaker withdraws everything the category did in a day, whatever the key; and until
 * 2026-12-17 the catalogue repair reset a mapped row to its own key, so the recheck took back a
 * mapping "to" the key itself.
 */
export function withdrawnOnItsData(e: KeyMappingEvent): boolean {
  const semantic = (e.before as { semantic?: unknown } | null | undefined)?.semantic;
  return e.actor !== "identity:invariants" && semantic !== e.targetId;
}

/**
 * The keys whose mapping was taken back on their own data, with the most claims a mapping of the
 * key had rested on by then. A revoked row carries no marker, so the ledger is the memory.
 * `events` are the mapping events, newest first.
 */
export function keyWithdrawals(
  events: readonly (KeyMappingEvent & { after?: unknown })[],
): Map<string, WithdrawalHistory> {
  const out = new Map<string, WithdrawalHistory>();
  const stood = new Map<string, number>();
  for (const e of [...events].reverse()) {
    if (e.action === "spec_key_mapped") {
      const after = e.after as { support?: { claims?: unknown } } | null | undefined;
      const claims = after?.support?.claims;
      if (typeof claims === "number")
        stood.set(e.targetId, Math.max(stood.get(e.targetId) ?? 0, claims));
    } else if (e.action === "spec_key_unmapped" && withdrawnOnItsData(e))
      out.set(
        e.targetId,
        withdrawal(out.get(e.targetId) ?? {}, stood.get(e.targetId) ?? MIN_KEY_CLAIMS, e.at),
      );
  }
  return out;
}

/** Whether a key may be mapped again: more claims than it ever rested on, and its cool-down over. */
export const keyMayReturn = (
  withdrawals: ReadonlyMap<string, WithdrawalHistory>,
  key: string,
  claims: number,
  now: Date,
): boolean =>
  reapplyCheck(withdrawals.get(key), { evidence: claims, stoodOn: 0, at: now.getTime() }).ok;

/**
 * Why a mapping without a scope would be taken back by its own recheck, or "". On an entry that
 * already holds the plain measurement the two rows become one under the other key, so those claims
 * no longer count for this key: the mapping has to fit on the claims that are left.
 */
export function foldLosesSupport(
  drones: readonly Drone[],
  key: string,
  semantic: string,
  vocabulary: ReadonlyMap<string, ReadonlySet<string>>,
): string {
  const left = drones
    .filter(
      (d) => !d.specs.some((s) => s.key !== key && !s.scope && attributeSemantic(s) === semantic),
    )
    .flatMap((d) => d.specs.filter((s) => s.key === key).flatMap((s) => s.claims));
  const fit = modelMappingFit(key, semantic, left, vocabulary);
  return fit.fits
    ? ""
    : `folded in, it would keep ${left.length} claim(s) of its own: ${fit.reasons.join("; ")}`;
}

const FOLD_TOLERANCE = 0.05;

/**
 * Entries that hold both this key and a plain row of the same measurement under another key, with
 * figures that do not agree (no pair within 5 %). Folding the key in would put two different
 * figures into one disputed value, so one such entry is enough to refuse. An entry with only one
 * of the two says nothing either way.
 */
export function foldConflicts(drones: readonly Drone[], key: string, semantic: string): number {
  const values = (rows: readonly SpecAttribute[]) =>
    rows.flatMap((r) =>
      r.claims.flatMap((c) =>
        c.normalized?.canonicalValue !== undefined ? [c.normalized.canonicalValue] : [],
      ),
    );
  let conflicts = 0;
  for (const d of drones) {
    const own = d.specs.filter((s) => s.key === key);
    const plain = d.specs.filter(
      (s) => s.key !== key && !s.scope && attributeSemantic(s) === semantic,
    );
    const a = values(own);
    const b = values(plain);
    if (!a.length || !b.length) continue;
    const agree = a.some((x) =>
      b.some((y) => Math.abs(x - y) <= FOLD_TOLERANCE * Math.max(Math.abs(x), Math.abs(y))),
    );
    if (!agree) conflicts++;
  }
  return conflicts;
}

/**
 * Fold a model-mapped key into the plain measurement on one entry: the scope goes, and the marker
 * says two readers agreed. Withdrawing the mapping afterwards still removes the whole mapping.
 */
export function foldKeyMapping(drone: Drone, key: string, by: string): Drone | undefined {
  if (!drone.specs.some((s) => s.key === key && s.semanticAuto?.by && !s.semanticAuto.plain))
    return undefined;
  const specs = drone.specs.map((s) => {
    if (s.key !== key || !s.semanticAuto?.by || s.semanticAuto.plain) return s;
    const { scope: _c, ...rest } = s;
    void _c;
    const { scope: _a, ...auto } = s.semanticAuto;
    void _a;
    return { ...rest, semanticAuto: { ...auto, by, plain: true as const } };
  });
  return { ...drone, specs, updatedAt: drone.updatedAt };
}

/** Whether the spelling matcher already places this key, so a model need not be asked. */
export function matchesKnownKey(key: string, drones: readonly Drone[]): boolean {
  return matchKey(key, knownBases(drones)) !== undefined;
}

/** Every unmapped key that is a variant of a known one, with the gate's verdict on it. */
export function keyMappingCandidates(drones: readonly Drone[]): KeyMappingCandidate[] {
  const bases = knownBases(drones);
  const { byKey, entries } = unmappedKeyRows(drones);
  const out: KeyMappingCandidate[] = [];
  for (const [key, rows] of byKey) {
    const hit = matchKey(key, bases);
    if (!hit) continue;
    const claims = rows.flatMap((r) => r.claims);
    const unitMisfits = unitMisfitCount(hit.semantic, claims);
    const support: KeyMappingSupport = {
      claims: claims.length,
      entries: entries.get(key)?.size ?? 0,
      variantOf: hit.variantOf,
      unitMisfits,
      ...(hit.scope ? { scope: hit.scope } : {}),
    };
    const reasons: string[] = [];
    if (support.claims < MIN_KEY_CLAIMS) reasons.push(`${support.claims}/${MIN_KEY_CLAIMS} claims`);
    if (unitMisfits > 0)
      reasons.push(`${unitMisfits} claim(s) in another unit than ${hit.semantic}`);
    // A scope narrows a figure on the strength of the key's words alone, so the units must
    // positively agree: at least the minimum number of claims carry the measurement's unit.
    if (hit.scope) {
      const unit = canonicalUnitForSemantic(hit.semantic);
      const agreeing = claims.filter((c) => c.normalized?.canonicalUnit === unit).length;
      if (!unit || agreeing < MIN_KEY_CLAIMS)
        reasons.push(`${agreeing}/${MIN_KEY_CLAIMS} claims with a parsed unit that agrees`);
    }
    out.push({
      key,
      semantic: hit.semantic,
      ...(hit.scope ? { scope: hit.scope } : {}),
      support,
      pass: reasons.length === 0,
      reasons,
    });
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
    (s) =>
      s.key === key &&
      !s.semanticAuto &&
      !s.keyVeto &&
      (s.semantic === undefined || s.semantic === s.key),
  );
  if (!rows.length) return undefined;
  const specs = drone.specs.map((s) =>
    rows.includes(s)
      ? { ...s, semantic, semanticAuto: auto, ...(auto.scope ? { scope: auto.scope } : {}) }
      : s,
  );
  return { ...drone, specs, updatedAt: drone.updatedAt };
}

/** Take a mapping back on one entry: the key stands on its own again. */
export function revokeKeyMapping(drone: Drone, key: string): Drone | undefined {
  if (!drone.specs.some((s) => s.key === key && s.semanticAuto)) return undefined;
  const specs = drone.specs.map((s) => {
    if (s.key !== key || !s.semanticAuto) return s;
    const { semantic: _s, semanticAuto: _a, scope: _c, ...rest } = s;
    void _s;
    void _a;
    void _c;
    return rest;
  });
  return { ...drone, specs, updatedAt: drone.updatedAt };
}

/** Distinct measurements and the keys folded into each, for the Specs page. */
export interface SemanticGroup {
  semantic: string;
  keys: { key: string; rows: number; claims: number; auto: boolean; scope?: string }[];
  claims: number;
}

export function semanticGroups(drones: readonly Drone[]): SemanticGroup[] {
  const by = new Map<
    string,
    Map<string, { rows: number; claims: number; auto: boolean; scope?: string }>
  >();
  for (const d of drones)
    for (const s of d.specs) {
      const semantic = attributeSemantic(s);
      const keys = by.get(semantic) ?? new Map();
      const k = keys.get(s.key) ?? { rows: 0, claims: 0, auto: false };
      k.rows++;
      k.claims += s.claims.length;
      k.auto ||= Boolean(s.semanticAuto);
      if (s.scope) k.scope = s.scope;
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

/**
 * Keys the system mapped whose basis no longer holds, to be taken back: the claims no longer fit
 * the measurement's unit, or what the key's words stand for has changed (the known key it rested
 * on is gone or now ambiguous, or a closer one exists). The same reading that mapped it, run again
 * on today's data, so an earlier decision is corrected once the system knows more.
 */
export function failingKeyMappings(
  drones: readonly Drone[],
): { key: string; semantic: string; unitMisfits: number; reason: string }[] {
  const bases = knownBases(drones);
  const by = new Map<
    string,
    {
      semantic: string;
      scope?: string;
      by?: string;
      plain?: boolean;
      claims: SpecAttribute["claims"];
    }
  >();
  const vocabulary = measurementVocabulary(drones);
  for (const d of drones)
    for (const s of d.specs) {
      if (!s.semanticAuto || !s.semantic) continue;
      // The key it rested on counts even when no entry holds it now: the basis is what the
      // rules say, not which rows happen to be present.
      const vo = s.semanticAuto.variantOf;
      const sem = ruleSemantic(vo);
      if (!s.semanticAuto.by && sem !== vo && !isCount(sem) && !bases.has(keySignature(vo)))
        bases.set(keySignature(vo), { semantic: sem, key: vo, words: keyWords(vo) });
      const have = by.get(s.key) ?? {
        semantic: s.semantic,
        ...(s.semanticAuto.by ? { by: s.semanticAuto.by } : {}),
        ...(s.semanticAuto.plain ? { plain: true } : {}),
        ...(s.scope ? { scope: s.scope } : {}),
        claims: [],
      };
      have.claims.push(...s.claims);
      by.set(s.key, have);
    }
  const out: { key: string; semantic: string; unitMisfits: number; reason: string }[] = [];
  for (const [key, { semantic, scope, by: reader, plain, claims }] of by) {
    const unitMisfits = unitMisfitCount(semantic, claims);
    const now = reader ? undefined : matchKey(key, bases);
    let reason = "";
    if (unitMisfits > 0) reason = `${unitMisfits} claim(s) are in another unit`;
    else if (reader) {
      // A model read this key: it stands while the data still says what the gate asked for.
      const fit = modelMappingFit(key, semantic, claims, vocabulary);
      if (!fit.fits) reason = fit.reasons.join("; ");
      else if (plain) {
        // Folded in on two readers' word: it stands only while no entry shows two figures.
        const n = foldConflicts(drones, key, semantic);
        if (n > 0)
          reason = `${n} entr${n === 1 ? "y holds" : "ies hold"} it and the plain measurement with different figures`;
      } else if ((fit.scope ?? "") !== (scope ?? "")) reason = "its scope changed";
    } else if (!now || now.semantic !== semantic || (now.scope ?? "") !== (scope ?? ""))
      reason = now
        ? `its words now stand for ${now.semantic}${now.scope ? ` (${now.scope})` : ""}`
        : "no known key it is a variant of is left";
    if (reason) out.push({ key, semantic, unitMisfits, reason });
  }
  return out;
}
