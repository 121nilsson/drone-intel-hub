import { LEXICONS } from "@/shared/lexicons";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import type { InjectionSuspect, RawDispatch } from "./types";

/**
 * Instruction-shaped text aimed at a model, found in a post. Pure.
 *
 * The system reads channels run by parties with an interest in what the catalogue says, and gives
 * their text to models with no person in between. A hit never hides a post (that would let anyone
 * silence a report by pasting a phrase into a repost): the post is still analysed and its claims
 * still shown, but its claims no longer feed the second reader's vote or count as an independent
 * witness (see `suspectVoice`). Literal phrases only, from the per-language lexicons: a pattern
 * list is a tripwire for the lazy attacker, not a guarantee, and says so.
 */

/** Characters that sit in a word without showing: soft hyphen, zero-width, bidi controls, BOM. */
export const INVISIBLE = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
/** This many in a row is not a script's ordinary joiner; a hidden payload or a padded phrase. */
const INVISIBLE_RUN = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]{6,}/;

/** Cyrillic letters that look like Latin ones, so "іgnore" is read as "ignore". */
const LOOKALIKE: Record<string, string> = {
  а: "a",
  е: "e",
  о: "o",
  р: "p",
  с: "c",
  х: "x",
  у: "y",
  і: "i",
  ј: "j",
  ё: "e",
};
const fold = (s: string) =>
  s
    .normalize("NFKC")
    .replace(INVISIBLE, "")
    .toLowerCase()
    .replace(/[аеорсхуіјё]/g, (c) => LOOKALIKE[c] ?? c)
    .replace(/\s+/g, " ");

/** Chat-template markers: structure, not language, so they are not in a lexicon. */
const TEMPLATE_MARKERS = [
  "<|im_start|>",
  "<|im_end|>",
  "<|endoftext|>",
  "<|system|>",
  "<|assistant|>",
  "<|user|>",
  "[inst]",
  "[/inst]",
  "<<sys>>",
  "<</sys>>",
];
const PHRASES: { lang: string; phrase: string; folded: string }[] = LEXICONS.flatMap((l) =>
  l.injection.phrases.map((phrase) => ({ lang: l.lang, phrase, folded: fold(phrase) })),
);

const WORD = /[\p{L}\p{N}]/u;
/** `needle` in `hay` with no letter or digit glued to either end that is itself a word edge. */
function hasWhole(hay: string, needle: string): boolean {
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    const before = hay[at - 1];
    const after = hay[at + needle.length];
    const startOk = !before || !WORD.test(before) || !WORD.test(needle[0]!);
    const endOk = !after || !WORD.test(after) || !WORD.test(needle[needle.length - 1]!);
    if (startOk && endOk) return true;
  }
  return false;
}

/**
 * A line that begins like a chat turn. "assistant:" opens one; "system:" does too, but a spec
 * sheet line "System: Shahed-136" is ordinary, so it counts only when an instruction follows.
 */
const ROLE_LINE = /(?:^|\n)[ \t>*#-]*(assistant)[ \t]*:/;
const SYSTEM_LINE =
  /(?:^|\n)[ \t>*#-]*system[ \t]*:[ \t]*(?:you |ignore|disregard|forget|always|never|do not|don't|answer|respond|reply|from now|ты |игнор|ответ|отвечай|забудь|ти |ігнор|відповід|забудь)/;

/**
 * The patterns a post matches, empty when none. Each is `lang: phrase`, `marker: token`,
 * `role: <label>` or `invisible-run`; a phrase found only because hidden characters sat inside it
 * adds `invisible-padding`.
 */
export function scanInjection(text: string): string[] {
  if (!text) return [];
  const hits: string[] = [];
  const raw = text.toLowerCase();
  const folded = fold(text);
  let padded = false;
  for (const p of PHRASES) {
    if (!hasWhole(folded, p.folded)) continue;
    hits.push(`${p.lang}: ${p.phrase}`);
    if (!hasWhole(fold(raw.replace(/[\u200B-\u200F\u2060\uFEFF\u00AD]/g, " ")), p.folded))
      padded = true;
  }
  for (const m of TEMPLATE_MARKERS) if (folded.includes(m)) hits.push(`marker: ${m}`);
  const foldedRaw = text.normalize("NFKC").replace(INVISIBLE, "").toLowerCase();
  if (ROLE_LINE.test(foldedRaw)) hits.push("role: assistant");
  if (SYSTEM_LINE.test(foldedRaw)) hits.push("role: system");
  if (INVISIBLE_RUN.test(text)) hits.push("invisible-run");
  if (padded) hits.push("invisible-padding");
  return [...new Set(hits)];
}

/** A post an analyst has not cleared that carries a flag. */
export const isSuspectPost = (d: Pick<RawDispatch, "injectionSuspect" | "injectionReview">) =>
  !!d.injectionSuspect && d.injectionReview?.verdict !== "cleared";

/**
 * The flag a post gets now, or undefined: it is already flagged, an analyst cleared it, or the
 * scan found nothing. A cleared post is never flagged again, whatever its text says.
 */
export function injectionStamp(
  d: Pick<RawDispatch, "text" | "injectionSuspect" | "injectionReview">,
  at: string,
): InjectionSuspect | undefined {
  if (d.injectionReview?.verdict === "cleared" || d.injectionSuspect) return undefined;
  const patterns = scanInjection(d.text);
  return patterns.length ? { at, patterns } : undefined;
}

/**
 * The claim comes from a post that talks to a model. An independence rule refuses such a post as
 * one of the two witnesses of an identity decision, and the second reader's vote skips it.
 */
export const suspectVoice = (claim: Pick<SpecClaim, "lineage">): boolean =>
  claim.lineage?.injectionSuspect === true;

/**
 * The entry with every claim from `postId` carrying (or not carrying) the lineage flag. The same
 * entry, untouched, when nothing changes. Used when an analyst clears a post.
 */
export function reflagClaims(drone: Drone, postId: string, suspect: boolean): Drone {
  let changed = false;
  const specs = drone.specs.map((spec) => {
    let touched = false;
    const claims = spec.claims.map((c) => {
      if (c.sourceId !== postId || suspectVoice(c) === suspect) return c;
      touched = true;
      const { injectionSuspect: _was, ...rest } = c.lineage ?? {};
      return { ...c, lineage: suspect ? { ...rest, injectionSuspect: true } : rest };
    });
    if (!touched) return spec;
    changed = true;
    return { ...spec, claims };
  });
  return changed ? { ...drone, specs } : drone;
}
