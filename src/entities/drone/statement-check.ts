import { expectedUnit } from "./unit-policy";
import type { SpecAttribute } from "./types";
import type { VerifierRule } from "./verification-rules";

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
  | { applicable: true; rule: VerifierRule; verdict: "uncertain"; detail: string; clause: string };

/** Attributes that describe an order, a program or its schedule, not the system's own properties. */
const PROGRAM_KEY =
  /^(?:quantity(?:_.*)?|(?:additional|prototype|planned|total)_quantity|units?_(?:ordered|delivered|planned|built)|order(?:s|_.*)?|backlog|order_backlog|deployments?|development_(?:time|status|cost|stage)|program_(?:cost|status)|procurement(?:_.*)?|(?:required_)?fleet_size|deployment_duration|(?:delivery|lead)_time|delivery_(?:years?|dates?|start|schedule|timeline)|(?:advance_)?payments?|contract(?:_.*)?|production_(?:time|timeline|start|rate|capacity|volume))$/;

/**
 * What someone intends or is discussing, in the sentence that carries the figure. English,
 * Ukrainian and Russian: "скоротити цикл … до кількох секунд" is a target, not what the system does.
 */
const PLAN =
  /(?<!\p{L})(?:will (?:build|buy|order|procure|produce|deliver|field|develop|extend|increase|have|be)|would (?:build|buy|order|deliver|extend|increase|be)|plans? to|planned|intends? to|intended to (?:extend|increase|reach|achieve|build)|aims? to|aimed at|seeks? to|competes? to|to extend|being discussed|under discussion|is expected to|are expected to|expected to reach|could be|should (?:be|have|reach)|планує|планують|планується|планувалося|має намір|мають намір|має на меті|збирається|збираються|прагне|прагнуть|очікується|обговорюється|планирует|планируют|планируется|планировалось|намерен[аоы]?|намеревается|намереваются|собирается|собираются|стремится|стремятся|ожидается|обсуждается)(?!\p{L})|(?<!(?:дозволя[єю]\p{L}*|да[єю]т?ь? змогу|можна|вдал[оа]ся|вдалось|здатн\p{L}*|позволя\p{L}*|да[её]т? возможность|дают возможность|можно|удалось|способн\p{L}*)\s+)(?<!\p{L})(?:скоротити|збільшити|подовжити|сократить|увеличить|продлить)(?!\p{L})/iu;

/** A cost of using the system once, not its price: "firing cost $1.50 per shot". */
const PER_USE =
  /(?<!\p{L})(?:per|each|every)\s+(?:shot|engagement|round|firing|launch|intercept(?:ion)?|kill)(?!\p{L})|(?<!\p{L})(?:shot|engagement|firing)\s+costs?(?!\p{L})|costs?\s+(?:per|of each)\s+(?:shot|engagement)/iu;

/** The attributes whose figure carries a unit; a bare number there is a count of something else. */
const MEASURE_KEY =
  /(?:^|_)(?:weight|length|width|height|range|speed|altitude|endurance|payload)(?:_|$)/;
const BARE_COUNT =
  /^\s*(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*$/iu;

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
  const uncertain = (rule: VerifierRule, detail: string, clause = passage): StatementVerdict => ({
    applicable: true,
    rule,
    verdict: "uncertain",
    detail,
    clause: clause.slice(0, 300),
  });
  const key = spec.key.toLowerCase().replace(/[^a-z0-9]+/g, "_");
  if (PROGRAM_KEY.test(key))
    return uncertain(
      "attribute_words.program_figure",
      "a program or order figure, not a property of the system: it says what was ordered, built or planned",
    );
  const plan = PLAN.exec(passage);
  if (plan && /\d|\p{L}/u.test(value))
    return uncertain(
      "attribute_words.plan",
      `the sentence states a plan or a target ("${plan[0].trim()}"), not a property`,
    );
  const wider = WIDER.exec(passage);
  if (wider)
    return uncertain(
      "attribute_words.wider_platform",
      "the sentence is about the wider platform or family, not this entry",
    );

  if (/cost|price/.test(key) && !/per|shot|engagement|operating|hour|flight/.test(key)) {
    const use = PER_USE.exec(passage);
    if (use)
      return uncertain(
        "attribute_words.cost_of_use",
        `the figure is a cost of use ("${use[0].trim()}"), not the unit's price`,
      );
  }

  // An attribute with no unit anywhere that holds a bare number is a count of whatever the quote
  // counts ("fielded three Corsair drone boats" as a unit weight), not a measurement.
  if (!spec.unit && !expectedUnit(spec) && MEASURE_KEY.test(key) && BARE_COUNT.test(value))
    return uncertain("attribute_words.bare_count", "a bare count with no unit, not a measurement");

  const numeric = Boolean(expectedUnit(spec)) || /price|cost|budget/.test(key);
  if (numeric && latinOnly(value)) {
    if (/^\s*(?:long|wide|high|tall|heavy)(?!\p{L})/iu.test(value))
      return uncertain(
        "attribute_words.sentence_tail",
        "the value is the tail of a sentence, not a figure",
      );
    if (/(?<!\p{L})(?:of which|including)(?!\p{L})/iu.test(value))
      return uncertain(
        "attribute_words.covers_whole",
        "the figure covers a whole, and the value names a part of it",
      );
    if (!/\d/.test(value) && !NUMBER_WORD.test(value))
      return uncertain("attribute_words.no_figure", "the value has no figure in it");
  }
  return { applicable: false };
}
