import { UNTRUSTED_RULE, untrusted } from "@/entities/dispatch/untrusted-text";
import { canonicalUnitForSemantic } from "@/entities/normalization/semantic";
import {
  MIN_KEY_CLAIMS,
  matchesKnownKey,
  foldConflicts,
  foldLosesSupport,
  measurementVocabulary,
  modelMappingFit,
  unmappedKeyRows,
} from "./spec-key-healing";
import type { Drone } from "./types";

/**
 * A model reads the spec keys nothing maps yet and says which measurement each one is. It decides
 * nothing: its answer is a proposal that must pass `modelMappingFit`, which reads the data (the
 * claims carry the measurement's unit, and the key or the claims' quotes name the measurement).
 * Whatever the key adds beyond the measurement stays a scope. A proposal that fails is dropped and
 * the key is asked about again only when it gains claims.
 *
 * Pure: the prompt, the reading of the reply and the gate. The loop is
 * shared/infra/identity/spec-key-review.server.ts.
 */

export const KEYS_PER_REVIEW = 20;
export const SAMPLES_PER_KEY = 3;
export const MAX_MAPPED_PER_REVIEW = 5;

export interface ReviewKey {
  key: string;
  claims: number;
  samples: { value: string; unit: string; quote: string }[];
}

/**
 * The next keys to ask about: no rule and no spelling match maps them, at least the minimum of
 * their claims carry a parsed unit (the gate needs it), and they were not asked about at this many
 * claims already. `asked` maps a key to the claim count when it was last asked; `mayReturn` says
 * whether a key whose mapping was withdrawn may be mapped again at its claim count.
 */
export function nextReviewKeys(
  drones: readonly Drone[],
  asked: ReadonlyMap<string, number>,
  limit = KEYS_PER_REVIEW,
  mayReturn: (key: string, claims: number) => boolean = () => true,
): ReviewKey[] {
  const { byKey } = unmappedKeyRows(drones);
  const out: ReviewKey[] = [];
  for (const [key, rows] of byKey) {
    const claims = rows.flatMap((r) => r.claims);
    if (claims.length < MIN_KEY_CLAIMS) continue;
    if (claims.filter((c) => c.normalized?.canonicalUnit).length < MIN_KEY_CLAIMS) continue;
    if ((asked.get(key) ?? 0) >= claims.length) continue;
    if (!mayReturn(key, claims.length)) continue;
    if (matchesKnownKey(key, drones)) continue;
    out.push({
      key,
      claims: claims.length,
      samples: claims.slice(0, SAMPLES_PER_KEY).map((c) => ({
        value: String(c.raw ?? c.value).slice(0, 60),
        unit: c.normalized?.canonicalUnit ?? "",
        quote: (c.evidence ?? "").slice(0, 160),
      })),
    });
  }
  return out.sort((a, b) => b.claims - a.claims || a.key.localeCompare(b.key)).slice(0, limit);
}

/** The measurements a model may choose from: those the rules name and that have a unit. */
export function choosableMeasurements(
  drones: readonly Drone[],
): { semantic: string; unit: string; words: string[] }[] {
  return [...measurementVocabulary(drones)]
    .flatMap(([semantic, words]) => {
      const unit = canonicalUnitForSemantic(semantic);
      return unit && !semantic.endsWith(".count") ? [{ semantic, unit, words: [...words] }] : [];
    })
    .sort((a, b) => a.semantic.localeCompare(b.semantic));
}

export function keyReviewPrompt(
  keys: readonly ReviewKey[],
  measurements: readonly { semantic: string; unit: string; words: string[] }[],
): { system: string; prompt: string } {
  const system =
    'You tidy the attribute names of a catalogue of drone and counter-drone systems. Each attribute name (key) was invented by an extractor and has a few sample figures with the sentence each came from. For each key, say which measurement from the list it is, or null when none of them is that quantity. A key that only narrows a measurement ("engagement_range_low_altitude" narrows range) still belongs to that measurement. Pick a measurement only when the samples are that quantity in that unit; when unsure answer null. Also say whether the key narrows the measurement to a condition (an altitude band, a target type, a variant, a year, a configuration): narrower is true then, false when the key is just another name for the measurement itself. Reply in json: {"keys":[{"key":string,"semantic":string|null,"narrower":boolean}]}. Use only the keys and measurements given. ' +
    UNTRUSTED_RULE;
  const list = measurements
    .map((m) => `${m.semantic} (${m.unit}): ${m.words.join(" ")}`)
    .join("\n");
  const body = keys
    .map(
      (k) =>
        `${k.key} (${k.claims} claims)\n${k.samples
          .map((s) => `  - ${s.value}${s.unit ? ` [${s.unit}]` : ""}: "${s.quote}"`)
          .join("\n")}`,
    )
    .join("\n");
  return { system, prompt: `Measurements:\n${list}\n\nKeys:\n${untrusted(body, "samples")}` };
}

export interface KeyReply {
  key: string;
  semantic: string;
  /** False only when the reader said the key is the measurement itself; absent counts as narrower. */
  narrower: boolean;
}

/** The reply's proposals; nulls and malformed rows are dropped. Never throws. */
export function readKeyReply(raw: unknown): KeyReply[] {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const list = Array.isArray(obj["keys"]) ? (obj["keys"] as unknown[]) : [];
  return list.flatMap((r) => {
    const o = (r ?? {}) as Record<string, unknown>;
    const key = typeof o["key"] === "string" ? o["key"].trim() : "";
    const semantic = typeof o["semantic"] === "string" ? o["semantic"].trim() : "";
    return key && semantic ? [{ key, semantic, narrower: o["narrower"] !== false }] : [];
  });
}

export interface CheckedKey {
  key: string;
  /** The reader said the key is the measurement itself, which a second reader is asked to confirm. */
  synonym: boolean;
  semantic: string;
  scope?: string;
  claims: number;
  entries: number;
}

/** The proposals that pass the data gate, and why the others do not. One answer per key. */
export function checkKeyProposals(
  reply: readonly KeyReply[],
  asked: readonly ReviewKey[],
  drones: readonly Drone[],
): { accepted: CheckedKey[]; rejected: { key: string; reason: string }[] } {
  const { byKey, entries } = unmappedKeyRows(drones);
  const vocabulary = measurementVocabulary(drones);
  const askedKeys = new Set(asked.map((a) => a.key));
  const accepted: CheckedKey[] = [];
  const rejected: { key: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const r of reply) {
    if (seen.has(r.key)) continue;
    seen.add(r.key);
    if (!askedKeys.has(r.key) || !byKey.has(r.key)) {
      rejected.push({ key: r.key, reason: "not a key that was asked about" });
      continue;
    }
    const claims = byKey.get(r.key)!.flatMap((row) => row.claims);
    const fit = modelMappingFit(r.key, r.semantic, claims, vocabulary);
    if (!fit.fits) {
      rejected.push({ key: r.key, reason: fit.reasons.join("; ") });
      continue;
    }
    const lost = fit.scope ? "" : foldLosesSupport(drones, r.key, r.semantic, vocabulary);
    if (lost) {
      rejected.push({ key: r.key, reason: lost });
      continue;
    }
    accepted.push({
      key: r.key,
      synonym: !r.narrower,
      semantic: r.semantic,
      ...(fit.scope ? { scope: fit.scope } : {}),
      claims: claims.length,
      entries: entries.get(r.key)?.size ?? 0,
    });
  }
  return { accepted, rejected };
}

export interface SynonymVote {
  key: string;
  semantic: string;
  /** provider/model that said it. */
  by: string;
}

/**
 * Model-mapped keys one reader called the measurement itself, that no second reader has answered
 * about, and that still stand as scoped mappings. `votes` are the first readers' answers,
 * `answered` the keys a second reader already ruled on (either way).
 */
export function pendingSynonyms(
  drones: readonly Drone[],
  votes: readonly SynonymVote[],
  answered: ReadonlySet<string>,
): SynonymVote[] {
  const standing = new Map<string, string>();
  for (const d of drones)
    for (const s of d.specs)
      if (s.semanticAuto?.by && !s.semanticAuto.plain && s.semantic)
        standing.set(s.key, s.semantic);
  return votes.filter((v) => !answered.has(v.key) && standing.get(v.key) === v.semantic);
}

export function confirmPrompt(
  pending: readonly SynonymVote[],
  drones: readonly Drone[],
): { system: string; prompt: string } {
  const system =
    'You tidy the attribute names of a catalogue of drone and counter-drone systems. A key was read as a measurement. Say whether the key is the measurement itself, only another name for it, or whether it limits it to a condition (an altitude band, a target type, a variant, a year, a configuration), in which case it is a different figure. Reply in json: {"keys":[{"key":string,"same":boolean}]}, same true only when nothing narrower is meant. When unsure answer false. ' +
    UNTRUSTED_RULE;
  const claimsOf = new Map<string, Drone["specs"][number]["claims"]>();
  for (const d of drones)
    for (const s of d.specs) claimsOf.set(s.key, [...(claimsOf.get(s.key) ?? []), ...s.claims]);
  const body = pending
    .map((p) => {
      const samples = (claimsOf.get(p.key) ?? [])
        .slice(0, SAMPLES_PER_KEY)
        .map(
          (c) =>
            `  - ${String(c.raw ?? c.value).slice(0, 60)}: "${(c.evidence ?? "").slice(0, 160)}"`,
        );
      return `${p.key} -> ${p.semantic}\n${samples.join("\n")}`;
    })
    .join("\n");
  return { system, prompt: `Keys:\n${untrusted(body, "samples")}` };
}

/** Each key a second reader answered about, true when it said the key is the measurement itself. */
export function readConfirmReply(raw: unknown): Map<string, boolean> {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const list = Array.isArray(obj["keys"]) ? (obj["keys"] as unknown[]) : [];
  const out = new Map<string, boolean>();
  for (const r of list) {
    const o = (r ?? {}) as Record<string, unknown>;
    if (typeof o["key"] === "string" && typeof o["same"] === "boolean")
      out.set(o["key"].trim(), o["same"]);
  }
  return out;
}

/** Of the keys two readers agreed on, those no entry contradicts and the recheck would keep. */
export function foldable(
  agreed: readonly SynonymVote[],
  drones: readonly Drone[],
): { fold: SynonymVote[]; refused: { key: string; reason: string }[] } {
  const fold: SynonymVote[] = [];
  const refused: { key: string; reason: string }[] = [];
  const vocabulary = measurementVocabulary(drones);
  for (const v of agreed) {
    const lost = foldLosesSupport(drones, v.key, v.semantic, vocabulary);
    const n = foldConflicts(drones, v.key, v.semantic);
    if (n > 0)
      refused.push({
        key: v.key,
        reason: `${n} entr${n === 1 ? "y holds" : "ies hold"} it and the plain measurement with different figures`,
      });
    else if (lost) refused.push({ key: v.key, reason: lost });
    else fold.push(v);
  }
  return { fold, refused };
}
