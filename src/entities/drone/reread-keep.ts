import { claimCounts, claimGrade } from "./claim-review";
import { numeralKey } from "./name-key";
import { attributeSemantic, sameAttribute } from "./spec-engine";
import type {
  Candidate,
  ClaimVerification,
  Drone,
  ExtractedSpec,
  SpecAttribute,
  SpecClaim,
} from "./types";
import { figuresIn } from "./value-in-quote";
import { verifyClaim } from "./verification-claim";
import { evidencePassagesWithContext, fold } from "./verification-evidence";
import { applyHeldSet } from "./verification-held";
import { recountSources } from "./verification-sources";

/**
 * Whether a figure an earlier reading of a post filed stays when the latest reading of that post
 * does not repeat it. A reading is not complete: a model that skips a sentence has not said that
 * the sentence is wrong. But a re-read is also how a wrong figure leaves the catalogue, so an old
 * figure stays only when nothing in the new reading speaks against it and something other than the
 * old reading speaks for it.
 *
 * Against it:
 * - `restated`: the new reading states this attribute of this system, or the same figure under
 *   another attribute. The new reading stands. This is also why re-reads cannot pile up: an
 *   attribute holds one reading's figures of a post at a time.
 * - `other_system`: the new reading files the same figure from the same sentence under another
 *   system, or its reading of this system was refused as this entry.
 * - `no_quote`: the claim's quote is not in the post as it is now.
 * - `rejected`: today's checks reject it, or a verdict on it already keeps it out of the count.
 *
 * For it: today's checks verify it, a reader's vote confirms it, or the new reading gives the same
 * figure for this very name in a part that was not filed (it waits in the Queue or was discarded).
 * Without any of these it is `unsupported`. Judged by hand on the archive's lost headline figures
 * (2026-12-22): of the 14 this rule keeps because the checks verify them, none was wrong; of those they leave
 * uncertain about one in five was (a launcher given its missile's range, a munition its carrier's
 * length), which is too many to keep.
 *
 * A claim that is no measurement is `no_figure`: a role or an engine is worded anew by every
 * reading, so one sentence read twice could not be told from two facts.
 */
export type RereadVerdict =
  "stands" | "restated" | "other_system" | "no_quote" | "rejected" | "unsupported" | "no_figure";

/** One system's part of a reading, as its candidate stores it, whatever became of the candidate. */
export type ReadingPart = Pick<
  Candidate,
  "extraction" | "resolvedInto" | "refusedEntryId" | "status"
>;

/** The latest reading of a post, and what an old claim of the post is checked against. */
export interface Reread {
  reading: readonly ReadingPart[];
  /** The post's own words as they are now, and apart from them what a model read in its images. */
  text: string;
  imageText?: string | undefined;
  /** The catalogue as readers see it. */
  catalog: readonly Drone[];
  /** The entry an id answers to: a part filed under a merged-away id is about the keeper. */
  canonical: (id: string) => string;
  /** The held verifier pass paths (verification-held.ts). */
  held?: ReadonlySet<string> | undefined;
  at: string;
}

/**
 * How sure an unfiled part must be to speak for a figure. Below it the part is mostly a name the
 * text scan matched, and filing it here is the mistake the new reading declined to make again.
 */
const PARKED_CONFIDENCE = 0.8;

const figuresOf = (s: { raw?: string; value: number | string }) =>
  figuresIn(s.raw ?? String(s.value));

const sharesFigure = (a: readonly number[], b: readonly number[]) => a.some((n) => b.includes(n));

/** A name as it is spelled, less case, spacing and punctuation. */
const spelled = (name: string) => fold(name).replace(/[^\p{L}\p{N}]+/gu, "");

/** The sentences of the post a quote stands in, by their place. */
function placesOf(text: string, quote: string | undefined): Set<number> {
  const out = new Set<number>();
  for (const p of quote ? evidencePassagesWithContext(text, quote) : [])
    for (let i = 0; i < (p.at?.sentences ?? 0); i++) out.add(p.at!.index + i);
  return out;
}

export function afterReread(
  drone: Drone,
  spec: SpecAttribute,
  claim: SpecClaim,
  now: Reread,
): { verdict: RereadVerdict; verification?: ClaimVerification } {
  const semantic = attributeSemantic(spec);
  const figures = figuresOf(claim);
  if (!claim.normalized || !figures.length) return { verdict: "no_figure" };
  const post = [now.text, now.imageText].filter((t) => t?.trim()).join("\n\n");
  const quote = claim.evidence?.trim();
  if (!quote || !fold(post).includes(fold(quote))) return { verdict: "no_quote" };

  const own = now.canonical(drone.id);
  const entry = now.catalog.find((d) => d.id === own) ?? drone;
  const names = [entry.name, entry.cyrillic, ...entry.aliases].flatMap((n) => (n ? [n] : []));
  const spellings = new Set(names.map(spelled));
  const sounds = new Set(names.map(numeralKey));
  const places = placesOf(post, quote);
  let elsewhere = false;
  let repeated = false;
  for (const part of now.reading) {
    const { extraction } = part;
    const name = extraction.name;
    if (part.refusedEntryId !== undefined && now.canonical(part.refusedEntryId) === own)
      return { verdict: "other_system" };
    const filed = part.resolvedInto !== undefined && now.canonical(part.resolvedInto) === own;
    // A part without a name says what the post states, not whose it is.
    if (!filed && !name) continue;
    // "RAAVEN" sounds like the catalogue's RAVEN and is another system, so a part that only sounds
    // like this one can speak against the figure and never for it.
    const spelt = !!name && spellings.has(spelled(name));
    const mine = filed || spelt || (!!name && sounds.has(numeralKey(name)));
    const parked = spelt && !part.resolvedInto && extraction.confidence >= PARKED_CONFIDENCE;
    for (const s of extraction.specs) {
      const same = attributeSemantic(s) === semantic;
      const sameFigure = sharesFigure(figures, figuresOf(s));
      const at: ReadonlySet<number> = sameFigure ? placesOf(post, s.evidence) : new Set();
      const sameSentence = [...at].some((i) => places.has(i));
      if (parked && same && sameFigure) repeated = true;
      // The same figure of this system without a quote that can be found is taken as this one.
      else if (mine && (same || (sameFigure && (sameSentence || !at.size))))
        return { verdict: "restated" };
      else if (!mine && sameSentence) elsewhere = true;
    }
  }
  if (elsewhere) return { verdict: "other_system" };

  let verification = verifyClaim({
    drone: entry,
    spec,
    claim,
    text: now.text,
    imageText: now.imageText,
    catalog: now.catalog,
    at: now.at,
  });
  if (verification && now.held) verification = applyHeldSet(verification, now.held);
  const checked = { ...claim, ...(verification ? { verification } : {}) };
  const verdict = !claimCounts(checked)
    ? "rejected"
    : repeated || claimGrade(checked) === "confirmed"
      ? "stands"
      : "unsupported";
  return { verdict, ...(verification ? { verification } : {}) };
}

/** Whether two claims of one attribute state one figure. */
const sameFigures = (a: SpecClaim, b: SpecClaim) =>
  String(a.value) === String(b.value) || sharesFigure(figuresOf(a), figuresOf(b));

/** The claims put on the entry's row for the attribute, or on a new row when it has none. */
function withClaims(drone: Drone, spec: SpecAttribute, claims: SpecClaim[]): Drone {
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
 * `next` (the entry with the new reading in place of the old) with what stands of the old reading
 * put back. `before` is the entry as it was stored, `mine` says which claims are the post's.
 *
 * An analyst's verdict is not the re-read's to take away: a ruled claim the new reading does not
 * reproduce stays as it is, whatever the new reading says. One figure of an attribute is kept once,
 * however many copies earlier readings left.
 */
export function keepUnrepeated(
  before: Drone,
  next: Drone,
  mine: (c: SpecClaim) => boolean,
  now: Reread | undefined,
): Drone {
  let out = next;
  for (const spec of before.specs) {
    const semantic = attributeSemantic(spec);
    const fresh = next.specs
      .filter((s) => attributeSemantic(s) === semantic)
      .flatMap((s) => s.claims.filter(mine));
    const kept: SpecClaim[] = [];
    for (const claim of spec.claims) {
      if (!mine(claim)) continue;
      const mark = {
        since: claim.unrepeated?.since ?? now?.at ?? new Date().toISOString(),
        readings: (claim.unrepeated?.readings ?? 0) + 1,
      };
      if (claim.review) {
        if (!fresh.some((c) => String(c.value) === String(claim.value)))
          kept.push({ ...claim, unrepeated: mark });
        continue;
      }
      if (!now || fresh.length || kept.some((k) => sameFigures(k, claim))) continue;
      const { verdict, verification } = afterReread(before, spec, claim, now);
      if (verdict === "stands")
        kept.push({ ...claim, ...(verification ? { verification } : {}), unrepeated: mark });
    }
    out = withClaims(out, spec, kept);
  }
  return out;
}

/**
 * The entry without what was kept of a post in place of a reading that waited in the Queue, now
 * that the reading is filed (`stated`) or taken back (`stated` absent). Filing it beside the kept
 * copy would add one more copy at every re-read. A claim an analyst ruled on stays.
 */
export function withoutUnrepeated(
  drone: Drone,
  sourceId: string | undefined,
  stated?: readonly ExtractedSpec[],
): Drone {
  const semantics = stated && new Set(stated.map((s) => attributeSemantic(s)));
  const goes = (s: SpecAttribute, c: SpecClaim) =>
    !!c.unrepeated &&
    !c.review &&
    c.sourceId === sourceId &&
    (!semantics || semantics.has(attributeSemantic(s)));
  if (!sourceId || !drone.specs.some((s) => s.claims.some((c) => goes(s, c)))) return drone;
  return {
    ...drone,
    specs: drone.specs.flatMap((s) => {
      const claims = s.claims.filter((c) => !goes(s, c));
      return claims.length || !s.claims.length ? [{ ...s, claims }] : [];
    }),
  };
}
