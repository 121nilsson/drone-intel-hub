import { expectedUnit } from "./unit-policy";
import type { SpecAttribute } from "./types";

/**
 * Whether a figure is stated as a property of the system. The other checks ask whether the quote is
 * in the post, whether the unit fits and whether the sentence names the system. They pass a figure
 * that is all of that and still not a fact about the system, which is how nine of 38 audited
 * `verified` claims were wrong (formal evaluation, 2026-11):
 *
 * - a program or order figure filed as a spec ("order backlog 40 aircraft", "five Vectis aircraft");
 * - a plan, a target or a discussion ("will build five", "is being discussed", "competes to
 *   extend range to 1,000 km"): what someone intends, not what the system does;
 * - a value with no figure in it ("millions of dollars", "behind obstacles"). A stored value that
 *   has its attribute's words around a real figure ("range of 20 kilometers") is not this: the
 *   figure is right and consensus reads it from the parsed reading;
 * - a figure about the wider platform or family ("the broader Valkyrie platform can travel").
 *
 * It never fails a claim: each reading is a hint a person can overrule. A claim it flags is
 * uncertain, so consensus shows the value as `unconfirmed` and does not let it add to a confirmed
 * one (claimGrade), instead of presenting it as verified.
 */

export type StatementVerdict =
  | { applicable: false }
  | { applicable: true; verdict: "uncertain"; detail: string; clause: string };

/** Attributes that describe an order, a program or its schedule, not the system's own properties. */
const PROGRAM_KEY =
  /^(?:quantity(?:_.*)?|(?:additional|prototype|planned|total)_quantity|units?_(?:ordered|delivered|planned|built)|order(?:s|_.*)?|backlog|order_backlog|deployments?|development_(?:time|status|cost|stage)|program_(?:cost|status))$/;

/** What someone intends or is discussing, in the sentence that carries the figure. */
const PLAN =
  /(?<!\p{L})(?:will (?:build|buy|order|procure|produce|deliver|field|develop|extend|increase|have|be)|would (?:build|buy|order|deliver|extend|increase|be)|plans? to|planned|intends? to|intended to (?:extend|increase|reach|achieve|build)|aims? to|aimed at|seeks? to|competes? to|to extend|being discussed|under discussion|is expected to|are expected to|expected to reach|could be)(?!\p{L})/iu;

/** The wider platform or family, not the entry: "the broader Valkyrie platform can travel". */
const WIDER =
  /(?<!\p{L})(?:broader|wider|overall|entire|whole|general)\s+[\p{L}\d-]+\s+(?:platform|family|series|programme|program)(?!\p{L})|platform specifications?/iu;

const NUMBER_WORD =
  /(?<!\p{L})(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|hundred|thousand|million|billion)(?!\p{L})/iu;

/** Latin script only: a Cyrillic or other value is not judged for English words. */
const latinOnly = (s: string) => !/[^\s\p{P}\p{S}\p{N}\p{Script=Latin}]/u.test(s);

export function statementVerdict(
  spec: SpecAttribute,
  value: string,
  passage: string,
): StatementVerdict {
  const uncertain = (detail: string, clause = passage): StatementVerdict => ({
    applicable: true,
    verdict: "uncertain",
    detail,
    clause: clause.slice(0, 300),
  });
  const key = spec.key.toLowerCase().replace(/[^a-z0-9]+/g, "_");
  if (PROGRAM_KEY.test(key))
    return uncertain(
      "a program or order figure, not a property of the system: it says what was ordered, built or planned",
    );
  const plan = PLAN.exec(passage);
  if (plan && /\d|\p{L}/u.test(value))
    return uncertain(
      `the sentence states a plan or a target ("${plan[0].trim()}"), not a property`,
    );
  const wider = WIDER.exec(passage);
  if (wider) return uncertain("the sentence is about the wider platform or family, not this entry");

  const numeric = Boolean(expectedUnit(spec)) || /price|cost|budget/.test(key);
  if (numeric && latinOnly(value)) {
    if (!/\d/.test(value) && !NUMBER_WORD.test(value))
      return uncertain("the value has no figure in it");
  }
  return { applicable: false };
}
