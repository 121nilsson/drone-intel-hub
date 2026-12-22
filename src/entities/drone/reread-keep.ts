import { attributeSemantic, sameAttribute } from "./spec-engine";
import { numeralKey } from "./name-key";
import type { Candidate, ClaimVerification, Drone, SpecAttribute, SpecClaim } from "./types";
import { figuresIn } from "./value-in-quote";
import { verifyClaim } from "./verification-claim";
import { evidencePassagesWithContext, fold } from "./verification-evidence";
import { applyHeldSet } from "./verification-held";
import { recountSources } from "./verification-sources";

/** One system's part of a reading, as its candidate stores it, whatever became of the candidate. */
export type ReadingPart = Pick<Candidate, "extraction" | "resolvedInto" | "refusedEntryId">;

/** The latest reading of a post, and what a figure an earlier one stated is checked against. */
export interface Reread {
  reading: readonly ReadingPart[];
  /** The post's own words as they are now. */
  text: string;
  /** The catalogue as readers see it. */
  catalog: readonly Drone[];
  /** The entry an id answers to: a part filed under a merged-away id is about the keeper. */
  canonical: (id: string) => string;
  /** The held verifier pass paths (verification-held.ts). */
  held?: ReadonlySet<string> | undefined;
  at: string;
}

export const figuresOf = (s: { raw?: string; value: number | string }) =>
  figuresIn(s.raw ?? String(s.value));

export const sharesFigure = (a: readonly number[], b: readonly number[]) =>
  a.some((n) => b.includes(n));

/** The sentences of the post a quote stands in, by their place. */
function placesOf(text: string, quote: string | undefined): Set<number> {
  const out = new Set<number>();
  for (const p of quote ? evidencePassagesWithContext(text, quote) : [])
    for (let i = 0; i < (p.at?.sentences ?? 0); i++) out.add(p.at!.index + i);
  return out;
}

/** A name as it is spelled, less case, spacing and punctuation. */
const spelled = (name: string) => fold(name).replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * Today's verdict on a figure that an earlier reading of a post stated and the latest does not
 * mention, when it may return; undefined when it may not. A model that skips a sentence has not said
 * the sentence is wrong, but a re-read is also how a wrong figure leaves the catalogue, so:
 *
 * - the latest reading must not speak against it: not state the attribute, or the same figure, of
 *   this system (filed, waiting or discarded: that reading stands), not give the sentence's figure
 *   to another system, and not have been refused as this entry;
 * - the verifier must verify it now, on the post as it is now. Uncertain is not enough, and neither
 *   is the extractor having read it twice: that would be the extractor vouching for itself.
 */
export function stillStands(
  drone: Drone,
  spec: SpecAttribute,
  claim: SpecClaim,
  now: Reread,
): ClaimVerification | undefined {
  const semantic = attributeSemantic(spec);
  const figures = figuresOf(claim);
  if (!figures.length || !claim.evidence?.trim()) return undefined;
  const own = now.canonical(drone.id);
  const entry = now.catalog.find((d) => d.id === own) ?? drone;
  const names = [entry.name, entry.cyrillic, ...entry.aliases].flatMap((n) => (n ? [n] : []));
  const known = new Set(names.flatMap((n) => [spelled(n), numeralKey(n)]));
  const places = placesOf(now.text, claim.evidence);
  for (const { extraction, resolvedInto, refusedEntryId } of now.reading) {
    if (refusedEntryId !== undefined && now.canonical(refusedEntryId) === own) return undefined;
    const { name } = extraction;
    const mine =
      (resolvedInto !== undefined && now.canonical(resolvedInto) === own) ||
      (!!name && (known.has(spelled(name)) || known.has(numeralKey(name))));
    // A part without a name says what the post states, not whose it is.
    if (!mine && !name) continue;
    for (const s of extraction.specs) {
      if (mine && attributeSemantic(s) === semantic) return undefined;
      if (!sharesFigure(figures, figuresOf(s))) continue;
      const at = placesOf(now.text, s.evidence);
      // The same figure of this system without a quote that can be found is taken as this one.
      if ([...at].some((i) => places.has(i)) || (mine && !at.size)) return undefined;
    }
  }
  const verification = verifyClaim({
    drone: entry,
    spec,
    claim,
    text: now.text,
    catalog: now.catalog,
    at: now.at,
  });
  const ruled = verification && now.held ? applyHeldSet(verification, now.held) : verification;
  return ruled?.state === "verified" ? ruled : undefined;
}

/** The claims put on the entry's row for the attribute, or on a new row when it has none. */
export function withClaims(drone: Drone, spec: SpecAttribute, claims: SpecClaim[]): Drone {
  if (!claims.length) return drone;
  const row = drone.specs.find((s) => sameAttribute(s, spec));
  return {
    ...drone,
    specs: row
      ? drone.specs.map((s) =>
          s === row ? recountSources({ ...s, claims: [...s.claims, ...claims] }) : s,
        )
      : [...drone.specs, { ...spec, claims }],
  };
}

/**
 * `next` (the entry with a post's new reading in place of the old) with the claims an analyst ruled
 * on that the new reading does not reproduce. The verdict is not the re-read's to take away, and a
 * rejected figure that left with its verdict could be put back by the repair (reread-restore.ts).
 * `mine` says which claims are the post's.
 */
export function keepRuled(before: Drone, next: Drone, mine: (c: SpecClaim) => boolean): Drone {
  let out = next;
  for (const spec of before.specs) {
    const semantic = attributeSemantic(spec);
    const again = new Set(
      next.specs
        .filter((s) => attributeSemantic(s) === semantic)
        .flatMap((s) => s.claims.filter(mine).map((c) => String(c.value))),
    );
    out = withClaims(
      out,
      spec,
      spec.claims.filter((c) => c.review && mine(c) && !again.has(String(c.value))),
    );
  }
  return out;
}
