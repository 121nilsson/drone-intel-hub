import { attributeFamily, AUDIT_BUDGET, errorRateUpperBound, textLanguage } from "./audit";
import { textHash, type EntailmentQuestion } from "./entailment";
import { modelFamily } from "./identity-jury";
import type { StoredEntailmentVerdict } from "./types";
import { STRATUM_MIN } from "./verifier-controls";

/**
 * How often the second reader contradicts an answer that is known to be right, which decides whether
 * its "contradicted" may hold a value the deterministic checks verified (reader-hold.ts).
 *
 * The true controls (verifier-controls.ts) cannot decide that: they are verified claims taken for
 * right because the checks passed them, and what a hold is for is the ones among them that are
 * wrong. Of 13 such contradictions read by hand on 2026-12-29, 11 were right, and the true controls
 * count every one as a false objection. So the reader is asked about the known answers of the git
 * corpus and Wikidata's, which were settled without the verifier's verdict and without this reader.
 *
 * Counted per model family over all attributes and languages: the question is whether this reader
 * denies what a post says, and the answers are too few to split further. Pure.
 */

/** The kind these controls are stored as (migration 057), apart from the ones a vote rests on. */
export const KNOWN_ANSWER_KIND = "known_answer";

/**
 * Answers per model family after which no more are asked, once they settle it. A record that says
 * neither (3 false of 150 has a bound of 5.1 %) goes on for as long as there are answers.
 */
export const KNOWN_ANSWERS_ENOUGH = 150;

/** What the reader is asked an answer's figure as. A measure without a plain name is left out. */
export const MEASURE_NAME: Readonly<Record<string, string>> = {
  "range.max": "Range",
  "range.link": "Control link range",
  "range.detection": "Detection range",
  "range.engagement": "Engagement range",
  "payload.capacity": "Payload capacity",
  "payload.warhead": "Warhead weight",
  "speed.max": "Maximum speed",
  "speed.cruise": "Cruise speed",
  "speed.stated": "Speed",
  "endurance.flight": "Endurance",
  "weight.launch": "Launch weight",
  "weight.mtow": "Maximum take-off weight",
  "weight.total": "Weight",
  "altitude.max": "Maximum altitude",
  "dimension.length": "Length",
  "dimension.wingspan": "Wingspan",
  "dimension.width": "Width",
  "dimension.height": "Height",
  "dimension.depth": "Depth",
  "dimension.diameter": "Diameter",
  "dimension.caliber": "Caliber",
};

/** A post with known answers, as the evaluation fixtures hold it. */
export interface KnownPost {
  id: string;
  text: string;
  expect: readonly { semantic: string; value: number | string; unit?: string; system?: string }[];
  expectNames?: readonly string[];
  nameAliases?: Readonly<Record<string, readonly string[]>>;
  sameSystem?: Readonly<Record<string, readonly string[]>>;
}

export interface KnownAnswer {
  /** Follows the text and the answer, so a corrected answer is a new one and its old record lapses. */
  id: string;
  postId: string;
  text: string;
  semantic: string;
  family: string;
  language: string;
  question: EntailmentQuestion;
}

/** Every answer that names one system and a measure the reader can be asked about, each once. */
export function knownAnswers(posts: readonly KnownPost[]): KnownAnswer[] {
  const out = new Map<string, KnownAnswer>();
  for (const post of posts)
    for (const e of post.expect) {
      const system = e.system ?? (post.expectNames?.length === 1 ? post.expectNames[0] : undefined);
      const attribute = MEASURE_NAME[e.semantic];
      if (!system || !attribute) continue;
      const value = `${e.value}${e.unit ? ` ${e.unit}` : ""}`;
      const id = `known:${textHash(post.text)}:${textHash(`${system}|${e.semantic}|${value}`)}`;
      if (out.has(id)) continue;
      out.set(id, {
        id,
        postId: post.id,
        text: post.text,
        semantic: e.semantic,
        family: attributeFamily(e.semantic),
        language: textLanguage(post.text),
        question: {
          ref: "1",
          system,
          aliases: [
            ...new Set([
              ...(post.nameAliases?.[system] ?? []),
              ...(post.sameSystem?.[system] ?? []),
            ]),
          ],
          attribute,
          value,
        },
      });
    }
  return [...out.values()];
}

/** One stored answer. The id carries the family, since each family is asked every question once. */
export interface KnownAnswerRow {
  claimId: string;
  verdict: StoredEntailmentVerdict;
  model: string | null;
}

export const knownControlId = (answer: Pick<KnownAnswer, "id">, model: string): string =>
  `${answer.id}@${modelFamily(model)}`;

/**
 * earned: the bound on its false objections is within budget, so its "contradicted" may hold a value.
 * over: it contradicts more right answers than the budget allows, so every hold it made is released.
 * too_few: neither can be said; it holds nothing new, and what it held stays.
 */
export type KnownStatus = "earned" | "over" | "too_few";

export interface KnownStanding {
  family: string;
  asked: number;
  supported: number;
  /** "contradicted" on a right answer. */
  falseObjections: number;
  /** "not_found" and "uncertain": a miss, never an objection. */
  missed: number;
  /** One-sided 95 % upper bound on the share of right answers it contradicts. */
  bound: number;
  status: KnownStatus;
}

/** Each family's record on the answers in force: one since corrected or taken back does not count. */
export function knownStandings(
  rows: readonly KnownAnswerRow[],
  inForce: readonly Pick<KnownAnswer, "id">[],
): KnownStanding[] {
  const current = new Set(inForce.map((a) => a.id));
  const byFamily = new Map<string, KnownAnswerRow[]>();
  for (const r of rows) {
    if (!r.model || !current.has(r.claimId.slice(0, r.claimId.lastIndexOf("@")))) continue;
    const family = modelFamily(r.model);
    byFamily.set(family, [...(byFamily.get(family) ?? []), r]);
  }
  return [...byFamily]
    .map(([family, mine]): KnownStanding => {
      const supported = mine.filter((r) => r.verdict === "supported").length;
      const falseObjections = mine.filter((r) => r.verdict === "contradicted").length;
      const decided = supported + falseObjections;
      const bound = errorRateUpperBound(decided, falseObjections);
      return {
        family,
        asked: mine.length,
        supported,
        falseObjections,
        missed: mine.length - decided,
        bound,
        status:
          decided < STRATUM_MIN
            ? "too_few"
            : bound <= AUDIT_BUDGET
              ? "earned"
              : falseObjections / decided > AUDIT_BUDGET
                ? "over"
                : "too_few",
      };
    })
    .sort((a, b) => b.asked - a.asked || a.family.localeCompare(b.family));
}

/**
 * The answers one run asks `model`, at most `limit` and one per post: the ones its family has not
 * been asked, in an order that follows the id and so has nothing to do with the attribute.
 */
export function planKnownAnswers(
  answers: readonly KnownAnswer[],
  asked: ReadonlySet<string>,
  model: string,
  limit: number,
  status: KnownStatus = "too_few",
): KnownAnswer[] {
  const family = `@${modelFamily(model)}`;
  const inForce = new Set(answers.map((a) => `${a.id}${family}`));
  const done = [...asked].filter((id) => inForce.has(id)).length;
  const room = status === "too_few" ? limit : Math.min(limit, KNOWN_ANSWERS_ENOUGH - done);
  const posts = new Set<string>();
  return answers
    .filter((a) => !asked.has(`${a.id}${family}`))
    .sort((a, b) => a.id.localeCompare(b.id))
    .filter((a) => !posts.has(a.postId) && posts.add(a.postId))
    .slice(0, Math.max(0, room));
}
