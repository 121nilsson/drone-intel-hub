import { canonicalUnitForSemantic } from "@/entities/normalization/semantic";
import {
  MIN_KEY_CLAIMS,
  matchesKnownKey,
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
 * claims already. `asked` maps a key to the claim count when it was last asked.
 */
export function nextReviewKeys(
  drones: readonly Drone[],
  asked: ReadonlyMap<string, number>,
  limit = KEYS_PER_REVIEW,
): ReviewKey[] {
  const { byKey } = unmappedKeyRows(drones);
  const out: ReviewKey[] = [];
  for (const [key, rows] of byKey) {
    const claims = rows.flatMap((r) => r.claims);
    if (claims.length < MIN_KEY_CLAIMS) continue;
    if (claims.filter((c) => c.normalized?.canonicalUnit).length < MIN_KEY_CLAIMS) continue;
    if ((asked.get(key) ?? 0) >= claims.length) continue;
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
    'You tidy the attribute names of a catalogue of drone and counter-drone systems. Each attribute name (key) was invented by an extractor and has a few sample figures with the sentence each came from. For each key, say which measurement from the list it is, or null when none of them is that quantity. A key that only narrows a measurement ("engagement_range_low_altitude" narrows range) still belongs to that measurement. Pick a measurement only when the samples are that quantity in that unit; when unsure answer null. Reply in json: {"keys":[{"key":string,"semantic":string|null}]}. Use only the keys and measurements given.';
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
  return { system, prompt: `Measurements:\n${list}\n\nKeys:\n${body}` };
}

export interface KeyReply {
  key: string;
  semantic: string;
}

/** The reply's proposals; nulls and malformed rows are dropped. Never throws. */
export function readKeyReply(raw: unknown): KeyReply[] {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const list = Array.isArray(obj["keys"]) ? (obj["keys"] as unknown[]) : [];
  return list.flatMap((r) => {
    const o = (r ?? {}) as Record<string, unknown>;
    const key = typeof o["key"] === "string" ? o["key"].trim() : "";
    const semantic = typeof o["semantic"] === "string" ? o["semantic"].trim() : "";
    return key && semantic ? [{ key, semantic }] : [];
  });
}

export interface CheckedKey {
  key: string;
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
    accepted.push({
      key: r.key,
      semantic: r.semantic,
      ...(fit.scope ? { scope: fit.scope } : {}),
      claims: claims.length,
      entries: entries.get(r.key)?.size ?? 0,
    });
  }
  return { accepted, rejected };
}
