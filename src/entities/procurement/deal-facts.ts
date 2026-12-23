import { readTime } from "@/entities/dispatch/post-time";
import { amountSentence, dealQuote } from "./deal-kind";
import type { Procurement } from "./types";

/**
 * What a record's quote plainly says about a deal beside its amount: how many, delivered when,
 * agreed when, and whether it is agreed at all. Each is given only when the quote states it once
 * and in so many words; two counts or two years say nothing about which one is the deal's, and are
 * left out. Read when shown, never stored.
 */

const NUMBER_WORDS: Record<string, number> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

/** Things that are bought by the piece. "10 years", "23 countries" and "2 orders" are not. */
const PIECE = [
  "missiles?|interceptors?|rockets?|bombs?|mines?|drones?|uavs?|uas|usvs?|ugvs?|loitering\\s+munitions?|munitions?|rounds?|shells?",
  "aircraft|airframes?|fighters?|jets?|helicopters?|tankers?|planes?|satellites?",
  "vehicles?|tanks?|howitzers?|launchers?|boats?|ships?|vessels?|corvettes?|frigates?|submarines?|robots?",
  "radars?|sensors?|jammers?|systems?|units?|kits?|batteries|prototypes?|terminals?|engines?|motors?",
  "ракет\\p{L}*|дрон\\p{L}*|безп[іи]лотник\\p{L}*|беспилотник\\p{L}*|танк\\p{L}*|л[іе]так\\p{L}*|самол[её]т\\p{L}*|винищувач\\p{L}*|истребител\\p{L}*",
  "вертол[іь][оеё]?т\\p{L}*|гелікоптер\\p{L}*|комплекс\\p{L}*|систем(?!а\\s)\\p{L}*|установ[ок]\\p{L}*|бронетранспортер\\p{L}*|бронемашин\\p{L}*|супутник\\p{L}*|спутник\\p{L}*|кор[ао]бл\\p{L}*|корвет\\p{L}*|м[іи]н(?!\\p{L})|снаряд\\p{L}*|одиниц\\p{L}*|единиц\\p{L}*",
].join("|");

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A number and, within five words, the thing it counts. The number stands alone: not money, not a
 * calibre, not part of "KC-46" or "2026".
 */
const counted = (thing: string, flags: string) =>
  new RegExp(
    `(?<![\\p{L}\\d.,$€£₽₴/–-]|[$€£]\\s)(\\d{1,3}(?:[ ,]\\d{3})+|\\d{1,5}|${Object.keys(NUMBER_WORDS).join("|")})(?![\\d.%]|,\\d)\\s+(?:(?!\\d+\\s)[^\\s,.;:()]+\\s+){0,5}?(?:${thing})(?![\\p{L}\\d])`,
    flags,
  );
const COUNTED_PIECE = counted(PIECE, "iu");

/**
 * How many pieces the deal is for: "15 more KC-46A tankers", "400 AIM-9X Sidewinder Block II
 * air-to-air missiles", "57 французьких САУ CAESAR" by the system's name.
 */
export function dealQuantity(
  p: Pick<Procurement, "amount" | "notes" | "systemNames">,
): number | undefined {
  const at = amountSentence(p);
  const text = at?.sentence ?? "";
  if (!at) return undefined;
  const names = (p.systemNames ?? [])
    .filter((n) => n.trim().length > 2)
    .map((n) => `${escape(n)}s?`);
  // Compiling the pieces together with a record's own names costs a millisecond or two, and few
  // quotes count anything. So first ask the two halves apart: the one is built once, the other is
  // small. The whole pattern finds something exactly when one of them does.
  if (!COUNTED_PIECE.test(text) && !(names.length && counted(names.join("|"), "iu").test(text)))
    return undefined;
  const count = counted([PIECE, ...names].join("|"), "giu");
  const seen = new Set<number>();
  for (const m of text.matchAll(count)) {
    const raw = m[1]!.toLowerCase();
    const n = NUMBER_WORDS[raw] ?? Number(raw.replace(/[ ,]/g, ""));
    const between = m[0].slice(raw.length);
    if (n >= 1990 && n <= 2060 && !/[ ,]/.test(raw)) continue;
    if (NOT_A_COUNT.test(between)) continue;
    if (NOT_THE_DEAL.test(text.slice(0, m.index))) continue;
    if (PER_PERIOD.test(text.slice(m.index + m[0].length))) continue;
    if (n > 0) seen.add(n);
  }
  return seen.size === 1 ? [...seen][0] : undefined;
}

/** Between the number and the thing: a measure, a span of time, money or another kind of count. */
const NOT_A_COUNT =
  /^\s*[-–]?\s*(?:mm|мм|cm|km|км|kg|кг|kw|квт|percent|times|million|billion|thousand|тис|тыс|млн|млрд|мільйон|мільярд|миллион|миллиард|х\b|x\b|of\s)|(?<!\p{L})(?:years?|months?|weeks?|days?|countr|compan|nations?|allies|рок|рік|лет|год|місяц|месяц)/iu;

/**
 * Before the number: a model's own number ("Block 70 variant", "Switchblade 600"), a part of the
 * count ("including 222"), what is worked on ("overhauls on six", "the Wing's three"), or what the
 * deal could still become.
 */
const NOT_THE_DEAL =
  /(?:[^.\s]\s+|^)(?!(?:Up|About|Around|The|An?|Another)\s)\p{Lu}[\p{L}\d-]*\s+$|['’]s\s+$|\bfor\s+the\s+$|\b(?:including|on|options?\s+for|grow\s+to|from(?:\s+(?:roughly|about|around))?)\s+$/u;

/** After the thing: an output, not a delivery. */
const PER_PERIOD =
  /^[^.;]{0,12}\b(?:an?\s+year|a\s+month|per\s+(?:year|month)|annually|monthly)\b/iu;

const MONTHS =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const DELIVERY = new RegExp(
  `\\b(?:deliver(?:y|ies|ed|ing)?|handover|enter(?:ing)?\\s+service)\\b[^.;\\n]{0,70}?\\b(?:in|by|from|until|through|before|during|to)\\s+(?:(?:early|late|mid)[- ]?|the\\s+(?:end|spring|summer|autumn|fall|winter)\\s+of\\s+)?(?:(?:${MONTHS})\\s+)?(20\\d\\d)\\b|(?<!\\p{L})(?:постав|достав)\\p{L}*[^.;\\n]{0,70}?(?<!\\d)(20\\d\\d)(?!\\d)`,
  "giu",
);

/** The year deliveries are stated for; the last of them when the quote gives a first and a last. */
export function deliveryYear(p: Pick<Procurement, "notes">): number | undefined {
  const years = [...dealQuote(p).quote.matchAll(DELIVERY)].map((m) => Number(m[1] ?? m[2]));
  return new Set(years).size === 1 ? years[0] : undefined;
}

const MONTH_AT: readonly RegExp[] = [
  /^(?:jan|січ|янв)/i,
  /^(?:feb|лют|фев)/i,
  /^(?:mar|берез|март)/i,
  /^(?:apr|квіт|апр)/i,
  /^(?:may|трав|ма[йяе])/i,
  /^(?:jun|черв|июн)/i,
  /^(?:jul|лип|июл)/i,
  /^(?:aug|серп|авг)/i,
  /^(?:sep|верес|сент)/i,
  /^(?:oct|жовт|окт)/i,
  /^(?:nov|листоп|нояб)/i,
  /^(?:dec|груд|дек)/i,
];
const AGREED = new RegExp(
  `(?<![\\p{L}\\d])(?:in|on|у|в|во)\\s+(?:(${MONTHS}|\\p{Script=Cyrillic}{4,10})\\s+)?(?:\\d{1,2},?\\s+)?((?:19|20)\\d\\d)(?!\\d|[-–]\\d)`,
  "giu",
);
/** What the year would then belong to: a delivery, a budget year, the end of a period. */
const OTHER_YEAR =
  /\b(?:deliver\w*|by|through|until|fiscal|FY|budget|expected|scheduled|begin\w*|start\w*|complet\w*|between|service|quarter)\b[^,;]*$|(?:постав|бюджет|заверш|фінанс|до)\p{L}*[^,;]*$/iu;

/** "from roughly 600 interceptors in 2025": the year of an output that is to grow. */
const OUTPUT_FROM = /\bfrom\s+(?:roughly\s+|about\s+|around\s+|some\s+)?\d[^;]*$/iu;

/** How far from the amount a date still belongs to the deal the amount is for. */
const NEAR = 90;

/** When the deal was made, where its sentence says so: "2018-03", or "2018" without a month. */
export function agreedAt(p: Pick<Procurement, "amount" | "notes">, reportedAt?: string) {
  const money = amountSentence(p);
  if (!money) return undefined;
  const text = money.sentence;
  const found = new Set<string>();
  for (const m of text.matchAll(AGREED)) {
    const gap = Math.max(m.index - money.to, money.from - (m.index + m[0].length));
    // "In March 2018, Poland signed ...": a date that opens the sentence dates all of it.
    if (gap > NEAR && text.slice(0, m.index).trim()) continue;
    const before = text.slice(0, m.index);
    if (OTHER_YEAR.test(before) || OUTPUT_FROM.test(before)) return undefined;
    const month = m[1] ? MONTH_AT.findIndex((r) => r.test(m[1]!)) + 1 : 0;
    if (m[1] && !month) return undefined;
    found.add(month ? `${m[2]}-${String(month).padStart(2, "0")}` : m[2]!);
  }
  if (found.size !== 1) return undefined;
  const at = [...found][0]!;
  const reported = readTime(reportedAt);
  // A year still to come is when something will happen, not when the deal was made.
  if (reported && Date.parse(at.length === 4 ? `${at}-01` : at) > reported) return undefined;
  return at;
}

/** Said of a deal that is not made: planned, possible, approved for sale, under negotiation. */
const NOT_SIGNED =
  /\b(?:potential|possible|proposed|prospective)\s+(?:[$€£]?[\d.,]+\s*\p{L}*\s+)?(?:\p{L}+\s+){0,2}(?:sales?|deals?|contracts?|package|purchase|order)\b|\bletter\s+of\s+intent\b|\b(?:plans?|planning|intends?|expected|set|wants?|hopes?|cleared)\s+to\s+(?:buy|purchase|order|procure|acquire|sign|award)\b|\bnegotiat\w+\b|\bcontract\s+talks\b|\boffer\s+letter\b|\bcould\s+be\s+worth\b|\bapproval\s+to\s+buy\b|\bcould\s+grow\s+to\b|\b(?:nears|close\s+to)\b|\bapprov\w+\s+(?:the\s+|a\s+)?(?:potential|possible|sale)\b|(?<!\p{L})план(?:ує|ують|ирует|ируют)\s+(?:укласти|закупити|придбати|купити|заключить|закупить|купить)|(?<!\p{L})потенц[іи]йн\p{L}*|(?<!\p{L})потенциальн\p{L}*|(?<!\p{L})(?:можлив|возможн)\p{L}{1,3}\s+(?:продаж|закуп|угод|сделк)/iu;

export type DealStage = "open" | "signed";

const SIGNED =
  /\b(?:signed|signs|awarded|awards|won|wins|ordered|orders|received|ratif\w+)\b|(?<!\p{L})(?:підписа|подписа|уклал|заключил|отрима|получил|замови|заказал)\p{L}*/iu;

/**
 * Whether a deal is agreed, where the quote says so: "open" when it is planned, possible or up for
 * approval, "signed" when it was signed, won or ordered. Undefined when the quote says neither.
 */
export function dealStage(p: Pick<Procurement, "notes">): DealStage | undefined {
  const { label, quote } = dealQuote(p);
  const text = `${label}\n${quote}`;
  return NOT_SIGNED.test(text) ? "open" : SIGNED.test(text) ? "signed" : undefined;
}
