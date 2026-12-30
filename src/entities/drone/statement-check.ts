import { figureDigits } from "./target-check";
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

/**
 * A record: "set a world record", "встановивши рекорд". Judged whatever capability word stands beside
 * it, and anywhere in the sentence: "reached a maximum of 400 km/h, a new record" is one flight.
 */
const RECORD = new RegExp(
  String.raw`(?<!\p{L})(?:${[
    String.raw`(?:world|speed|endurance|distance|national|new)\s(?:\p{L}{1,20}\s){0,3}records?|рекорд(?!смен)\p{L}*`,
    String.raw`set (?:an?|the)\s(?:\p{L}{1,20}\s){0,4}records?`,
    String.raw`record (?:flight|run|attempt)|record-(?:breaking|setting)|officially recorded flights?`,
  ].join("|")})(?!\p{L})`,
  "iu",
);
/** How a feat was measured, read in the figure's own clause: "a two-way speed of 727 km/h". */
const FEAT =
  /(?<!\p{L})(?:ferry|two-way|one-way run|(?<!(?:maximum|max|top) )ground speed)(?!\p{L})/iu;
/**
 * One flight told, for any figure of flying and in the figure's own clause: "then flew 875 miles
 * nonstop at 19,000 feet". Not "which first flew in 2014" or "flown by two operators".
 */
const FLOWN =
  /(?<!\p{L})(?:(?<!first )(?:flew|flown)(?! (?:by|in \d{4}))|cross-country|non-?stop|(?:completed|completing)\s(?:[\p{L}\d.,#&;’'-]{1,20}\s){0,6}flight|подола(?:в|ла|ло|ли)|преодолел\p{L}*)(?!\p{L})/iu;
/** Where one clause ends and the next begins; not the comma or the point inside a number. */
const CLAUSE_END = /[;!?]\s|[.,](?!\d)|\s(?:and|but|while|which|та|і|й|и|а|але|но)\s/giu;

/** A clause that goes on with the flight before it: "…, taking 3 hours and 10 minutes and reaching 358 mph". */
const GOES_ON =
  /^[\s,;]*(?:(?:and|та|і|й|и)\s+)?(?:\d|(?:reach(?:ed|ing)|taking|climb(?:ed|ing)|hitting|досяг\p{L}*|розігна\p{L}*|достиг\p{L}*|разогна\p{L}*)(?!\p{L}))/iu;

/** The clause around each place the figure stands, with the ones before it that it goes on from. */
function clausesOf(digits: string, passage: string): string[] {
  const ends = [...passage.matchAll(CLAUSE_END)].map((m) => m.index);
  const figure = new RegExp(`(?<![\\d.,])${digits.replace(/[.,]/g, "[.,]")}(?!\\d|[.,]\\d)`, "gu");
  return [...passage.matchAll(figure)].slice(0, 20).map((m) => {
    const end = ends.find((e) => e > m.index) ?? passage.length;
    const starts = [0, ...ends.filter((e) => e < m.index)];
    while (starts.length > 1 && GOES_ON.test(passage.slice(starts.at(-1), end))) starts.pop();
    return passage.slice(starts.at(-1), end);
  });
}

const PROPERTY =
  /(?<!\p{L})(?:range|endurance|дальн\p{L}*|дальніст\p{L}*|запас (?:ходу|хода)|автономн\p{L}*)(?!\p{L})/iu;
const FLYING_KEY = /range|endurance|speed|altitude|ceiling/;
/** Keys that ask for something else than how the system flies, or for the feat itself. */
const NOT_FLYING_KEY =
  /target|intercept|detect|engage|min|landing|record|test|demo|wind|environment|ferry|ground_speed/;

/**
 * A plan's words before the figure, in its own clause: "a planned range of 400 km", "selected to develop
 * a 500 kW laser", "will increase the range to 80 km". Of "from 20 to 30 km" the first is what it does
 * today (TODAY). Narrower than PLAN, which reads the whole
 * sentence and is as often about something else in it, so a reader's vote lifts that one and not this.
 */
const PLANNED_FIGURE = new RegExp(
  String.raw`(?<!\p{L})(?:${[
    String.raw`(?<!as )planned(?! for)(?: (?:maximum|max|top|operational))?(?: (?:range|speed|payload|endurance|length|weight|altitude|capacity)(?: of)?)?`,
    String.raw`(?:is|are) planned (?:at|to)|selected to (?:develop|build|design)`,
    String.raw`should (?:be(?! noted)|have|weigh|carry|reach|fly)|aims? to(?! (?:field|buy|acquire|procure|order|deliver|supply|produce)(?!\p{L}))|aimed to`,
    String.raw`will (?:increase|extend|raise)|would (?:extend|increase|allow)`,
    String.raw`is expected to (?:have|reach|cost|weigh|carry)|requirement (?:is|of)|(?:goal|objective) (?:is|of)`,
  ].join(
    "|",
  )})(?!\p{L})(?:(?!\s(?:and|but|while|which|та|і|й|и|а|але|но)\s)(?:[^.,;:]|[.,](?=\d))){0,110}$`,
  "iu",
);

const TODAY = /(?<!\p{L})(?:from|від|з|от)\s(?:(?:about|around|roughly|близько|около)\s)?$/iu;

/** A billion or more, in figures or in words. */
const BILLION =
  /(?<!\p{L})(?:billions?|bn|млрд|мільярд\p{L}*|миллиард\p{L}*)(?!\p{L})|\d\s?b(?![\p{L}\d])/iu;
/** One thing named as what the billion buys: a battery, a ship or an aircraft can cost it. */
const BIG_THING = String.raw`(?:batter(?:y|ies)|systems?|units?|ships?|submarines?|frigates?|destroyers?|carriers?|aircraft|батаре\p{L}*|комплекс\p{L}*|фрегат\p{L}*|корабл\p{L}*|есмин\p{L}*|эсмин\p{L}*)`;
const ONE_OF_IT = new RegExp(
  String.raw`(?<!\p{L})(?:${[
    String.raw`(?:one|a single|per|each|every|один|одн\p{L}{1,4}|кожн\p{L}{1,4}|кажд\p{L}{1,4})\s(?:[\p{L}\d-]{1,20}\s){0,4}${BIG_THING}`,
    String.raw`(?<!(?:for|of|on|to) )(?:an?|the)\s(?:(?!(?:for|of|program(?:me)?|project|contract|order|deal)\s)[\p{L}\d-]{1,20}\s){0,4}${BIG_THING}\s(?:costs?|is priced)`,
    String.raw`(?:unit|per-unit) (?:cost|price)`,
  ].join("|")})(?!\p{L})`,
  "iu",
);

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
  /(?<!\p{L})(?:(?:on|in) (?:the )?water|afloat|на воді|по воді|на воде|по воде|водою|водой)(?!\p{L})/iu;
const ON_LAND =
  /(?<!\p{L})(?:on (?:land|road|the ground)|overland|roads?|суш\p{L}*|суходол\p{L}*|по дорозі|по дороге|шосе|шоссе|ґрунт\p{L}*|грунт\p{L}*)(?!\p{L})/iu;

const WATER_LABEL = /(?<!\p{L})(?:water|afloat|вод(?:а|и|і|ы|е|ою|ой|у))(?!\p{L})/iu;

/** Figures of a passage, each with what is said around it: "(37 miles)" after one is not another. */
const FIGURE = /(?<![\p{L}\d.,-])\d{1,12}(?:[.,]\d{1,6}){0,4}/gu;

/**
 * Where a passage that names both land and water puts the figure, at every place it stands: "up to
 * 60 km on land and up to 8 km on water". What follows the figure up to the next comma, "and" or
 * figure says it; when that names neither, what stands between the figure before and this one does
 * ("on water: 8 km"). It does too when the words after run on into the next figure, which they are
 * about ("on water 8 km on land 60 km"). Undefined when a place names neither, or two places differ.
 */
function surfaceOf(digits: string, passage: string): "water" | "land" | undefined {
  // The same distance in the other unit: "60 km (37 miles) on land".
  const text = passage.replace(/\([^()]{0,40}\)/g, " ");
  const own = digits.replace(",", ".");
  const at = [...text.matchAll(FIGURE)];
  const surfaces = at.flatMap((m, i): ("water" | "land" | undefined)[] => {
    if (m[0].replace(",", ".") !== own) return [];
    const end = m.index + m[0].length;
    const rest = text.slice(end, at[i + 1]?.index ?? end + 80).slice(0, 80);
    const after = rest.split(/[.,;:!?]|(?<!\p{L})(?:and|but|while|та|і|й|и|а)(?!\p{L})/iu)[0]!;
    const before = text.slice(i ? at[i - 1]!.index + at[i - 1]![0].length : 0, m.index).slice(-80);
    const said = [after, before.split(/[.;!?]|,\s/u).at(-1)!].map((s) =>
      ON_WATER.test(s) === ON_LAND.test(s) ? undefined : ON_WATER.test(s) ? "water" : "land",
    );
    const runsOn = i + 1 < at.length && after === rest;
    return [(runsOn ? said[1] : undefined) ?? said[0] ?? said[1]];
  });
  const first = surfaces[0];
  return surfaces.every((s) => s === first) ? first : undefined;
}

/**
 * A radius as what the figure is: "a flight radius of up to 110 km", "110 km combat radius". How far
 * out a system can work and come back, about half of how far it flies. "Радіус дії" is left out: posts
 * write it of a missile's reach too. A radius says nothing of a figure that a range or a flight is
 * named beside, before or after it, nor of the one after its own ("combat radius of 650 km and a
 * 2,000 km ferry range"). The same distance in two units, or a span, is one figure.
 */
const DISTANCE_UNIT = String.raw`(?:km|kilomet(?:er|re)s?|miles?|mi|nmi|км|кілометр\p{L}{0,3}|километр\p{L}{0,3})`;
const FLIES = String.raw`(?:range|distance|endurance|ferry|one[ -]way|fl(?:y|ies|ew|own)(?!\p{L})|travel|дальн|дистанц|відстан|расстоян|перегон|запас|літа|лета|прол[іе]т)`;
const RADIUS = String.raw`(?:(?:flight|combat|operational|operating|tactical|mission|action)\s(?:radius|radii)|(?:бойов|тактичн|боев|тактическ)\p{L}{1,3}\sрад[іи]ус\p{L}{0,3})`;
const RADIUS_BEFORE = new RegExp(
  String.raw`(?<!\p{L}|(?:km|miles?|nmi|км|kilomet(?:er|re)s?)\s)${RADIUS}(?!\p{L})(?:(?!(?<!\p{L})${FLIES})[^.;!?\d]){0,60}(?:\d[\d.,]{0,9}\s?(?:(?:-|–|—|to|до)\s?|${DISTANCE_UNIT}\s?\(\s?))?$`,
  "iu",
);
/** "800 km range", "2,000 km maximum ferry range", and not "650 km and a range of". */
const RANGE_AFTER = new RegExp(
  String.raw`^\s?-?${DISTANCE_UNIT}\s(?:(?!(?:and|or|with|та|і|й|и|или|або)\s)[\p{L}-]{1,20}\s){0,2}${FLIES}`,
  "iu",
);
const RADIUS_AFTER = new RegExp(
  String.raw`^\s?-?${DISTANCE_UNIT}\s(?:of\s)?${RADIUS}(?!\p{L})`,
  "iu",
);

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

/**
 * A class of drones and its limits: "Group 3 UAVs having a take-off mass between 25 and 600 kg, an
 * operating altitude up to 18,000 ft". A definition opens with the weight; without that the words
 * are as often about the system ("a Group 3 UAS with a range of 500 km", "defeats Group 1-3 UAS with
 * a range of 15 km"). It ends where the sentence, a bracket or a turn back to the system does.
 */
const CLASS_LIMITS =
  /(?<!\p{L})(?:groups?|class(?:es)?|category|categories) (?:[1-5]|i{1,3}|iv|v)(?:\s?(?:-|–|to|and|through)\s?(?:[1-5]|i{1,3}|iv|v))?\s(?:uavs|drones|unmanned (?:aircraft systems|aerial vehicles|air vehicles)|threats|targets)(?:,?\s(?:having|with|weighing|that weigh|which weigh)|\s?\()\s?(?:(?:an?|the|maximum|max|gross|take-?off|launch|combined)\s){0,4}(?:mass|weight|mtow|(?:between |from |up to )?\d[\d.,]{0,8}(?:\s?(?:-|–|to|and)\s?\d[\d.,]{0,8})?\s?(?:kg|lbs?|pounds|kilograms)(?!\p{L}))(?:(?!(?<!\p{L})(?:it|its|while|but|at|out|has|have|can|within)(?!\p{L}))[^.;:!?)]|[.](?=\d)){0,200}$/iu;

/**
 * A span written out, both ends: "between 8 and 50", "from 8 km to 50 km", "8-50". "And" only after
 * "between": "a range of 300 and 500 km respectively" is two systems' figures. Bounded throughout,
 * since the text is anyone's.
 */
const NUM = String.raw`(?<![\d.,])(\d{1,12}(?:[.,]\d{1,6}){0,4})(?:\s?(\p{L}{1,3}(?:\/\p{L}{1,3})?))?`;
const SPAN = new RegExp(
  String.raw`(?<!\p{L})(?:between|між|между)\s${NUM}\s?(?:and|і|й|та|и)\s?${NUM}|${NUM}\s?(?:-|–|—|…|to|до)\s?${NUM}`,
  "giu",
);

/**
 * A part as what costs: "the electronics cost no more than $200", "вся електроніка коштує". Only as
 * the subject: the drone "з тепловізійною камерою коштує" is the one that costs.
 */
const PART_COSTS =
  /(?<!(?<!\p{L})(?:with|without|plus|and|including|carrying|using|having|has|carries|uses|з|із|зі|с|со|без|та|і|и)\s(?:[\p{L}\d.-]{1,20}\s){0,6})(?<!\p{L})(?:electronics|avionics|guidance sections?|engines?|motors?|batter(?:y|ies)|cameras?|components|електроніка|электроника|двигун|двигатель|двигуни|двигатели|батарея|камера|компоненти|компоненты|комплектуючі|комплектующие)\s(?:alone\s)?(?:costs?|(?:is|are) (?:priced|worth)|коштує|коштують|коштувала|коштував|стоит|стоят|стоила|стоил)(?!\p{L})[^.;:!?,]{0,40}$/iu;

/** The guidance section of a guided rocket is sold by itself, and its price is reported as the round's. */
const GUIDANCE_COSTS =
  /(?<!\p{L})guidance sections? (?:has|have) an? (?:unit )?(?:cost|price)(?!\p{L})[^.;:!?,]{0,40}$/iu;

/** The speed a gun gives its round, which is no speed of the system that has the gun. */
const MUZZLE_VELOCITY =
  /(?<!\p{L})(?:muzzle velocit(?:y|ies)|дульн\p{L}{2,3} швидк\p{L}{2,4}|(?:дульн|начальн)\p{L}{2,3} скорост\p{L}{1,3}|початков\p{L}{1,3} швидк\p{L}{2,4})(?!\p{L})(?:(?!\s(?:and|while|та|і|й|и)\s)[^.;!?\d]){0,40}$/iu;

/** "Minimum range of 1.5 km" under a key that asks how far the system reaches. */
const SHORTEST =
  /(?<!\p{L}|\d\s?)(?:min(?:imum|imal|\.)?|мінімальн\p{L}{1,3}|минимальн\p{L}{1,3})\s(?:[\p{L}-]{1,15}\s){0,2}(?:range|distance|(?:дальніст\p{L}{1,2}|дальност\p{L}{1,2})(?:\s(?:ураження|польоту|пуску|стрільби|поражения|пол[её]та|пуска|стрельбы))?)\s?(?:(?:of|is|was|:|–|-|—|становить|составляет)\s?){0,2}(?:about |around |approximately |only |близько |около )?$/iu;

/** What stands before the figure, at every place it stands in the passage. */
function placesOf(digits: string, passage: string): string[] {
  const figure = new RegExp(`(?<![\\d.,])${digits.replace(/[.,]/g, "[.,]")}(?!\\d|[.,]\\d)`, "gu");
  return [...passage.matchAll(figure)]
    .slice(0, 20)
    .map((m) => passage.slice(Math.max(0, m.index - 300), m.index));
}

/** What stands after the figure, at each of the same places. */
function afterOf(digits: string, passage: string): string[] {
  const figure = new RegExp(`(?<![\\d.,])${digits.replace(/[.,]/g, "[.,]")}(?!\\d|[.,]\\d)`, "gu");
  return [...passage.matchAll(figure)]
    .slice(0, 20)
    .map((m) => passage.slice(m.index + m[0].length, m.index + m[0].length + 60));
}

/** The number as written, for telling which end of a span is the higher: "1,500" is above "200". */
const magnitude = (s: string) =>
  Number(/^[1-9]\d{0,2}(?:[.,]\d{3})+$/.test(s) ? s.replace(/[.,]/g, "") : s.replace(",", "."));

/** The other end of the span a lone figure was taken from, when it is on the wrong side of it. */
function otherEnd(key: string, value: string, passage: string): string | undefined {
  const highest = /(?:^|_)max(?:imum)?(?:_|$)/.test(key);
  const lowest = /(?:^|_)min(?:imum)?(?:_|$)/.test(key);
  // "From 1,000 to 12,000 m" is how near and how far; "400 to 500 km" is one distance, not exactly known.
  const reach = !highest && !lowest && /(?:^|_)range$/.test(key);
  // "Mach 5 - 6,100 km/h" is one speed in two units.
  if ((highest === lowest && !reach) || /(?<!\p{L})(?:mach|мах)/iu.test(value)) return undefined;
  const figures = value.match(/\d+(?:[.,]\d+)*/g) ?? [];
  if (figures.length !== 1) return undefined;
  const own = magnitude(figures[0]!);
  // "Up to 8 km, and between 8 and 50" says both: only a figure that stands once is judged.
  const all = (passage.match(/(?<![\d.,])\d{1,12}(?:[.,]\d{1,6}){0,4}/g) ?? []).map(magnitude);
  if (all.filter((n) => n === own).length !== 1) return undefined;
  for (const m of passage.matchAll(SPAN)) {
    const [low, unit, high, highUnit] = (m[1] ? m.slice(1, 5) : m.slice(5)) as [
      string,
      string | undefined,
      string,
      string | undefined,
    ];
    // "50 kg to 300 km" is a load and a distance, not a span.
    if (unit && unit !== highUnit) continue;
    if (!(magnitude(low) < magnitude(high))) continue;
    if (highest && own === magnitude(low)) return high;
    // "40 km – 100 km with an external antenna" are two distances.
    const near = reach && !/\s[-–—]\s/.test(m[0]) && 2 * own < magnitude(high);
    if (near && own === magnitude(low)) return high;
    if (lowest && own === magnitude(high)) return low;
  }
  return undefined;
}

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

const keyOf = (spec: SpecAttribute) => spec.key.toLowerCase().replace(/[^a-z0-9]+/g, "_");

/**
 * Whether the sentence says the figure is another thing's than the attribute asks for: the limit of
 * a class of drones, the other end of a span, or a part's price. Asked also of a figure whose words
 * fit the attribute: "altitudes between 8 and 50 km" is an altitude, and 8 is not the highest.
 */
export function otherFigureVerdict(
  spec: SpecAttribute,
  value: string,
  passage: string,
): StatementVerdict {
  const digits = figureDigits(value);
  if (!digits) return { applicable: false };
  const key = keyOf(spec);
  const uncertain = (rule: VerifierRule, detail: string): StatementVerdict => ({
    applicable: true,
    rule,
    verdict: "uncertain",
    detail,
    clause: passage.slice(0, 300),
  });
  const places = placesOf(digits, passage);
  const everywhere = (re: RegExp) => places.length > 0 && places.every((p) => re.test(p));
  if (
    /weight|mass|mtow|altitude|ceiling|height|speed/.test(key) &&
    !/target|group|class/.test(key) &&
    everywhere(CLASS_LIMITS)
  )
    return uncertain(
      "attribute_words.class_figure",
      "the figure is the limit of a class of drones, not the system's own",
    );
  const end = otherEnd(key, value, passage);
  if (end)
    return uncertain(
      "attribute_words.other_end",
      `the figure is one end of a span, and ${end} is the one this attribute asks for`,
    );
  if (
    /speed/.test(key) &&
    !/muzzle|projectile|round|initial/.test(key) &&
    everywhere(MUZZLE_VELOCITY)
  )
    return uncertain(
      "attribute_words.muzzle_velocity",
      "the figure is how fast a round leaves the gun, not how fast the system moves",
    );
  if (/(?:^|_)range$/.test(key) && !/min/.test(key)) {
    // A digit in a name ("Tor-M2") is no place the figure stands.
    const said = places.filter((p) => !/\p{L}-?$/u.test(p));
    if (said.length > 0 && said.every((p) => SHORTEST.test(p)))
      return uncertain(
        "attribute_words.other_end",
        "the figure is the shortest range, and this attribute asks for the longest",
      );
  }
  const label = spec.label ?? "";
  if (/^(?:max_|maximum_|flight_)?range(?:_max)?$/.test(key) && !/radius|рад[іи]ус/iu.test(label)) {
    const after = afterOf(digits, passage);
    if (
      places.length > 0 &&
      places.every(
        (p, i) =>
          RADIUS_AFTER.test(after[i]!) || (RADIUS_BEFORE.test(p) && !RANGE_AFTER.test(after[i]!)),
      )
    )
      return uncertain(
        "attribute_words.radius",
        "the figure is a radius, how far out the system can work and come back, not how far it flies",
      );
  }
  if (/range/.test(key) && ON_WATER.test(passage) && ON_LAND.test(passage)) {
    const water = /water/.test(key) || WATER_LABEL.test(label);
    const land = /(?:^|_)(?:land|ground|road)(?:_|$)/.test(key) || ON_LAND.test(label);
    const surface = water === land ? undefined : surfaceOf(digits, passage);
    if (land && surface === "water")
      return uncertain("attribute_words.on_water", "the figure is for water, not for land");
    if (water && surface === "land")
      return uncertain("attribute_words.on_land", "the figure is for land, not for water");
  }
  if (
    /^(?:unit_)?(?:cost|price)$/.test(key) &&
    (everywhere(PART_COSTS) || everywhere(GUIDANCE_COSTS))
  )
    return uncertain("attribute_words.part_price", "the price is a part's, not the whole system's");
  return { applicable: false };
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
  const key = keyOf(spec);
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
  const digits = figureDigits(value);
  const places = digits ? placesOf(digits, passage) : [];
  if (
    places.length > 0 &&
    places.every((p) => PLANNED_FIGURE.test(p.slice(-140)) && !TODAY.test(p))
  )
    return uncertain(
      "attribute_words.planned_figure",
      "the words before the figure state a plan or a target, not what the system does",
    );
  if (FLYING_KEY.test(key) && !NOT_FLYING_KEY.test(key)) {
    const clauses = digits ? clausesOf(digits, passage) : [];
    const told = (words: RegExp) =>
      clauses.length > 0 && clauses.every((c) => words.test(c)) ? words.exec(clauses[0]!) : null;
    const event =
      RECORD.exec(passage.split(/;\s/).find((p) => !!digits && p.includes(digits)) ?? passage) ??
      told(FEAT) ??
      (CAPABILITY.test(passage) ? null : told(FLOWN));
    if (event)
      return uncertain(
        "attribute_words.one_flight",
        `the figure is one flight's ("${event[0].trim()}"), not what the system can do`,
      );
  }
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

  if (
    /^(?:unit_)?(?:cost|price)$/.test(key) &&
    (BILLION.test(value) || (!!digits && magnitude(digits) >= 1e9)) &&
    !ONE_OF_IT.test(passage)
  )
    return uncertain(
      "attribute_words.programme_money",
      "a billion or more is a programme's or an order's money, not one unit's price",
    );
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
    // "It got past the air defence, its range is 30 km": the figure's own clause names the property.
    const stated =
      !!digits &&
      clausesOf(digits, passage).every((c) => PROPERTY.test(c) && !ONE_FLIGHT.test(c)) &&
      places.length > 0;
    if (flown && !stated && !CAPABILITY.test(passage))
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
