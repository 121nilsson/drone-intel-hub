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

/** A cost of using the system, not its price: "$1.50 per shot", "година польоту F-35 коштує …". */
const PER_USE =
  /(?<!\p{L})(?:per|each|every)\s+(?:shot|engagement|round|firing|launch|intercept(?:ion)?|kill|(?:flight\s+)?hour)(?!\p{L})|(?<!\p{L})(?:shot|engagement|firing|flight[- ]hour)\s+costs?(?!\p{L})|costs?\s+(?:per|of each)\s+(?:shot|engagement)|(?<!\p{L})(?:(?:одного|одного\s+лазерного|кожного|каждого|один|за)\s+(?:постріл\p{L}*|выстрел\p{L}*)|годин\p{L}\s+польоту|час\p{L}?\s+пол[её]та|льотн\p{L}+\s+годин\p{L}|л[её]тн\p{L}+\s+час\p{L}?)(?!\p{L})/iu;

/** Money that is a deal's, an order's or a budget's, in the sentence that carries the figure. */
const DEAL =
  /(?<!\p{L})(?:contracts?|deals?|orders?|ordered|packages?|pledg\p{L}+|investments?|invest(?:ed|ing|s)?|funding|funds?|budgets?|sav(?:e|es|ed|ing|ings)|worth of|contracted|awarded|contract\p{L}*|контракт\p{L}*|замовлен\p{L}*|заказ\p{L}*|інвест\p{L}*|инвест\p{L}*|пакет\p{L}*|бюджет\p{L}*|фінансуван\p{L}*|финансирован\p{L}*)(?!\p{L})/iu;
/** Words that make the sentence's money one unit's after all. */
const PER_UNIT =
  /(?<!\p{L})(?:each|apiece|per (?:unit|missile|drone|round|system|aircraft|interceptor|vehicle|rocket|bomb|piece)|unit (?:cost|price)|costs?|priced?|одн\p{L}{1,4}|кожн\p{L}*|кажд\p{L}*|штук\p{L}*|за одиницю|за единицу|коштує|стоит|вартіст\p{L}*|стоимост\p{L}*|цін\p{L}*|цен\p{L}*)(?!\p{L})/iu;

/** What the system carries or fires, as a count: a number is one of its own, not of an order. */
const LOAD_KEY =
  /^(?:(?:number_of_|max_|total_)?(?:missiles?|rockets?|interceptors?|launchers?|bombs?|munitions?|antennas?|launch_tubes))(?:_(?:count|number|capacity|total))?$/;
const TRADE =
  /(?<!\p{L})(?:order(?:ed|s)?|deliver(?:ed|y|ies)?|procure\p{L}*|purchas\p{L}*|produc(?:e|es|ed|ing|tion)|suppl(?:y|ies|ied)|per year|a year|annual(?:ly)?|stockpiles?|needs?|замов\p{L}*|заказ\p{L}*|поста(?:в|ч)\p{L}*|закуп\p{L}*|виробництв\p{L}*|производств\p{L}*|на рік|в год|щороку|ежегодно)(?!\p{L})/iu;

/**
 * One flight told as an event: "flew 421 km", "landed 3 hours later", "подолав майже 30 км". What
 * was flown once is under what the system can do, by an amount the sentence does not say.
 */
const ONE_FLIGHT =
  /(?<!\p{L})(?:flew|travel(?:l)?ed|covered|completed|landed|logged|stayed (?:aloft|airborne)|remained (?:aloft|airborne)|was flown|trip|подола(?:в|ла|ло|ли)|пролет[іе](?:в|л|ла|ло|ли)|преодолел\p{L}*|долетел\p{L}*|долет[іи]\p{L}+|пройшо?в|прошел|прошёл|протрима\p{L}+|продержал\p{L}*)(?!\p{L})/iu;
/** Words that say the event was a capability shown, or that the sentence states one. */
const CAPABILITY =
  /(?<!\p{L})(?:can|could|capable|able to|up to|maximum|max|range of|endurance of|здатн\p{L}*|способн\p{L}*|мож(?:е|уть|ет)|могут|максимальн\p{L}*|до(?=\s*\d))(?!\p{L})/iu;

/** Satellite navigation named as what is missing, jammed or not needed. */
const WITHOUT_GNSS =
  /(?<!\p{L})(?:gps|gnss|satellite navigation|satellite)[- ]?(?:denied|free|independent|jamm\p{L}+|contested|degraded|spoof\p{L}+|alternative)|(?<!\p{L})(?:without|no|not|loss of|lose|losing|lost|absence of|instead of|replac\p{L}+|jam(?:s|med|ming)?|independent of|deny\p{L}*|denied|relian(?:ce|t) on)(?:\s+[\p{L}-]+){0,3}\s+(?:gps|gnss|satellite)|(?<!\p{L})(?:без|відсутн\p{L}*|отсутств\p{L}*|глуш\p{L}*|придушен\p{L}*|подавлен\p{L}*|втрат\p{L}*|потер\p{L}*)(?:\s+[\p{L}-]+){0,4}\s+(?:gps|gnss|супутник\p{L}*|спутник\p{L}*)/iu;

/** Satellite navigation named as what the system flies by, whatever else the sentence says of it. */
const WITH_GNSS =
  /(?<!\p{L})(?:us(?:e|es|ing)|pairs|combin(?:es|ing)|m-code|via|by)(?:\s+[\p{L}"“-]+){0,3}\s+["“]?(?:gps|gnss|satellite)(?![- ]?(?:denied|free|independent|jamm|degraded))|(?:gps|gnss|satellite)[- ](?:guided|aided)/iu;

/** The speed of what is shot at: "a target 10 inches wide and flying at 60 km/h". */
const TARGET_FLIES =
  /(?<!\p{L})(?:targets?|цел[ьиейя]\p{L}*|ціл[ьіейя]\p{L}*)(?!\p{L})(?:(?!\s(?:at|while|before)\s)[^.;]){0,80}?(?<!\p{L})(?:flying|moving|travel(?:l)?ing|летят\p{L}*|летить|летит|рухає\p{L}*|движ\p{L}*)(?!\p{L})/iu;

/** A speed that is a limit someone set, not what the system flies. */
const SPEED_LIMIT =
  /(?<!\p{L})(?:speed (?:limit|cap|restriction)s?|capped|\d+\s*(?:km\/h|kmh|mph|kph)\s+(?:cap|limit)|restrict(?:ed|ion|s)?|обмеж\p{L}*|огранич\p{L}*|ліміт\p{L}*|лимит\p{L}*)(?!\p{L})/iu;

const ON_WATER =
  /(?<!\p{L})(?:on (?:the )?water|afloat|на воді|по воді|на воде|по воде)(?!\p{L})/iu;
const ON_LAND =
  /(?<!\p{L})(?:on (?:land|road|the ground)|overland|roads?|суш\p{L}*|суходол\p{L}*|по дорозі|по дороге|шосе|шоссе|ґрунт\p{L}*|грунт\p{L}*)(?!\p{L})/iu;

/** The attributes whose figure carries a unit; a bare number there is a count of something else. */
const MEASURE_KEY =
  /(?:^|_)(?:weight|length|width|height|range|speed|altitude|endurance|payload)(?:_|$)/;
const BARE_COUNT =
  /^\s*(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*$/iu;

/** The wider platform or family, not the entry: "the broader Valkyrie platform can travel". */
const WIDER =
  /(?<!\p{L})(?:broader|wider|overall|entire|whole|general)\s+[\p{L}\d-]+\s+(?:platform|family|series|programme|program)(?!\p{L})|platform specifications?/iu;

/** "Several hundred" and "multi-million" are amounts, not numbers. */
const VAGUE = String.raw`(?<!(?:several|few|many|multi|multiple|couple of)[\s-]+(?:(?:hundred|thousand|million)[\s-]+)*)`;
const NUMBER_WORD = new RegExp(
  String.raw`(?<!\p{L})(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|${VAGUE}(?:hundred|thousand|million|billion)|(?:half an?|quarter of an?|(?:a )?dozen) (?:hours?|minutes?|kilomet(?:er|re)s?|km|miles?|met(?:er|re)s?|tons?|tonnes?|kilograms?|kg))(?!\p{L})`,
  "iu",
);

/** Latin script only: a Cyrillic or other value is not judged for English words. */
const latinOnly = (s: string) => !/[^\s\p{P}\p{S}\p{N}\p{Script=Latin}]/u.test(s);

/** Words a title-case headline capitalises before a real count: "With 32 Missile Cells". */
const COUNTS =
  /^(?:with|of|and|to|for|has|have|carr(?:y|ies)|fires?|over|than|at|least|about|around|nearly|from|its|the|by|in|on|all)$/iu;

/**
 * Whether a count's number belongs to a name: the word before it is capitalised ("Aster 30
 * missiles", "Arrow 4 missile"), or a word that numbers things ("Block 2 missile", "Mach 2
 * missiles", "проєкту 11356"). Read in the post's own letters: a lower-case word before the number
 * is a verb or a preposition, and the number a count.
 */
function numberInName(value: string, written: string): boolean {
  const figure = /\d+/.exec(value)?.[0];
  if (!figure) return false;
  const at = [
    ...written.matchAll(new RegExp(`(\\p{L}[\\p{L}\\d'’-]*)[\\s-]+${figure}(?![\\d.,]*\\d)`, "gu")),
  ];
  // Every place must read so: "the Aster 30 battery fires 30 missiles" states a count too.
  return (
    at.length > 0 &&
    at.length ===
      [...written.matchAll(new RegExp(`(?<![\\d.,])${figure}(?![\\d.,]*\\d)`, "gu"))].length &&
    at.every(
      (m) =>
        (/^\p{Lu}/u.test(m[1]!) && m.index > 0 && !COUNTS.test(m[1]!)) ||
        /^(?:block|mach|project|zone|mark|про[єе]кт\p{L}*|мах\p{L}?|блок\p{L}*|зон\p{L}*)$/iu.test(
          m[1]!,
        ),
    )
  );
}

export function statementVerdict(
  spec: SpecAttribute,
  value: string,
  passage: string,
  /** The passage as the post writes it, for the capitals; the folded one when there is none. */
  written = passage,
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
  // Before the rules about the sentence: this one says the value is wrong whatever it is about, and
  // no reader's vote confirms it (`ABOUT_THE_FIGURE` in claim-review.ts).
  const numeric = Boolean(expectedUnit(spec)) || /price|cost|budget/.test(key);
  if (numeric && latinOnly(value) && !/\d/.test(value) && !NUMBER_WORD.test(value))
    return uncertain("attribute_words.no_figure", "the value has no figure in it");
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

  if (/^(?:unit_)?(?:cost|price)|(?:cost|price)$/.test(key) && !/program|total/.test(key)) {
    const deal = DEAL.exec(passage);
    if (deal && !PER_UNIT.test(passage))
      return uncertain(
        "attribute_words.deal_value",
        `the money is a deal's or a budget's ("${deal[0].trim()}"), not one unit's price`,
      );
  }
  if (LOAD_KEY.test(key)) {
    if (numberInName(value, written))
      return uncertain(
        "attribute_words.number_in_name",
        'the number is part of a name ("Arrow 4 missile"), not a count',
      );
    const trade = TRADE.exec(passage);
    if (trade)
      return uncertain(
        "attribute_words.traded_count",
        `a count of what was ordered, built or delivered ("${trade[0].trim()}"), not of what one system carries`,
      );
  }
  if (/^(?:max_|maximum_|operational_|flight_)?(?:range|endurance)(?:_max)?$/.test(key)) {
    const flown = ONE_FLIGHT.exec(passage);
    if (flown && !CAPABILITY.test(passage))
      return uncertain(
        "attribute_words.one_flight",
        `the figure is one flight's ("${flown[0].trim()}"), not what the system can do`,
      );
  }
  if (/guidance|navigation/.test(key) && /gps|gnss|satellite|супутник|спутник/iu.test(value)) {
    const gone = WITHOUT_GNSS.exec(passage);
    if (gone && !WITHOUT_GNSS.test(value) && !WITH_GNSS.test(passage))
      return uncertain(
        "attribute_words.without_it",
        `the sentence names satellite navigation as missing or jammed ("${gone[0].trim()}")`,
      );
  }
  if (/speed/.test(key) && !/target|intercept/.test(key)) {
    if (TARGET_FLIES.test(passage))
      return uncertain(
        "attribute_words.target_speed",
        "the speed is the target's, not the system's own",
      );
    const limit = SPEED_LIMIT.exec(passage);
    if (limit)
      return uncertain(
        "attribute_words.speed_limit",
        `the speed is a limit someone set ("${limit[0].trim()}"), not the system's own`,
      );
  }
  if (/range.*(?:land|ground|road)|(?:land|ground|road).*range/.test(key)) {
    if (ON_WATER.test(passage) && !ON_LAND.test(passage))
      return uncertain("attribute_words.on_water", "the figure is for water, not for land");
  }

  // An attribute with no unit anywhere that holds a bare number is a count of whatever the quote
  // counts ("fielded three Corsair drone boats" as a unit weight), not a measurement.
  if (!spec.unit && !expectedUnit(spec) && MEASURE_KEY.test(key) && BARE_COUNT.test(value))
    return uncertain("attribute_words.bare_count", "a bare count with no unit, not a measurement");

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
  }
  return { applicable: false };
}
