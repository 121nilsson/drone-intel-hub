import { isProductionFigure, isWeight } from "./display";
import type { Procurement } from "./types";

/**
 * What a procurement record is about. The extraction files every sum of money in a report as a
 * "contract value", so a state budget, an aid package and a start-up's funding round stand beside
 * the contracts, and the record does not say which it is. Its own quote usually does: the words
 * nearest the amount name it ("a $141 million contract", "€50M aid package"). Read when shown,
 * never stored, and `unstated` when no such word stands in the sentence with the amount: an amount
 * nobody named is not filed as a contract.
 */
export type DealKind = "contract" | "budget" | "aid" | "valuation" | "other" | "unstated";
export const DEAL_KINDS: readonly DealKind[] = [
  "contract",
  "budget",
  "aid",
  "valuation",
  "other",
  "unstated",
];

/**
 * Kinds of sum that somebody gives somebody for something. A company's worth, its own books, a unit
 * price or a production rate ties no supplier to a buyer.
 */
export const isDeal = (kind: DealKind): boolean => kind !== "valuation" && kind !== "other";
/** Kinds with a supplier and a buyer. A budget and an aid package name who pays and who gets. */
export const hasParties = (kind: DealKind): boolean => kind === "contract" || kind === "unstated";

type DealText = Pick<Procurement, "amount" | "notes" | "customer" | "currency">;

const LABEL_MAX = 80;
/** Labels that sums of every kind get, so they say nothing about which kind this one is. */
const PLAIN_LABEL =
  /^(?:contract\s*(?:\/\s*\w+\s*)?value(?:\s*\((?:usd|eur|gbp)\))?|unit\s+(?:cost|price).*|price_total|total\s+(?:cost|price))$/i;

/** The record's notes are the extraction's label and the report's own words after it. */
export function dealQuote(p: Pick<Procurement, "notes">): { label: string; quote: string } {
  const notes = p.notes ?? "";
  const i = notes.indexOf(":");
  if (i <= 0 || i >= LABEL_MAX) return { label: "", quote: notes.trim() };
  return { label: notes.slice(0, i).trim(), quote: notes.slice(i + 1).trim() };
}

/** Sentences of a quote. "the U.S. Navy" and "Tec-Masters Inc. won" are not two. */
function sentences(quote: string): { text: string; start: number }[] {
  const out: { text: string; start: number }[] = [];
  let from = 0;
  for (const m of quote.matchAll(
    /\n+|(?<![\p{L}.]\p{Lu}|\b(?:Inc|Corp|Ltd|Co|No|St|vs|approx|млн|млрд|дол|тис|тыс|руб|грн))[.!?]["”»)]?\s+(?=["“«(]?[\p{Lu}\d])/giu,
  )) {
    const end = m.index + m[0].length;
    out.push({ text: quote.slice(from, end), start: from });
    from = end;
  }
  out.push({ text: quote.slice(from), start: from });
  return out.filter((s) => s.text.trim());
}

/** The digits an amount opens with, as the quote writes them: "€1,5 мільярди" → "1,5". */
const digitsOf = (amount: string | undefined) => /\d(?:[\d.,\s]*\d)?/.exec(amount ?? "")?.[0];

/**
 * The sentence that states the amount, where in it, and where in the quote the sentence starts
 * (`at`). Undefined when the quote has not got it.
 */
export function amountSentence(
  p: Pick<Procurement, "amount" | "notes">,
): { sentence: string; at: number; from: number; to: number } | undefined {
  const digits = digitsOf(p.amount);
  if (!digits) return undefined;
  const { quote } = dealQuote(p);
  // Whole numbers only: "5" is not in "15", and "$1" stands for the start of "$1.5 trillion".
  const at = new RegExp(`(?<![\\d.,])${digits.replace(/[.\s]/g, "\\$&")}(?!\\d)`).exec(quote);
  if (!at) return undefined;
  const s = sentences(quote)
    .filter((x) => x.start <= at.index)
    .at(-1)!;
  const from = at.index - s.start;
  return { sentence: s.text, at: s.start, from, to: from + digits.length };
}

const re = (source: string) => new RegExp(source, "giu");

/**
 * Words that name each kind, English, Ukrainian and Russian. A word that could name two kinds
 * ("package", "funding" alone, "programme") is left out or stands with the word that settles it.
 */
const WORDS: Record<Exclude<DealKind, "unstated">, RegExp> = {
  contract: re(
    [
      String.raw`\b(?:sub)?contracts?\b(?!\s+(?:personnel|soldiers?))`,
      String.raw`\bcontracted\b`,
      String.raw`(?<!\bin\s)\borders?\b(?!\s+of\s+magnitude)|\bordered\b`,
      String.raw`\bdeals?\b|\bagreements?\b|\bletter\s+of\s+intent\b`,
      String.raw`\bawards?\b|\bawarded\b|\bawarding\b`,
      String.raw`\b(?:foreign\s+military|potential|possible|approved|proposed|arms)\s+sales?\b|\bsales?\s+(?:of|to)\b|\bprocurement,?\s+(?:is\s+)?(?:worth|valued)\b|\bsold\b`,
      String.raw`\bpurchas(?:e|es|ed|ing)\b|\bbuys?\b|\bbuying\b|\bbought\b|\bprocure[ds]?\b`,
      String.raw`\bis\s+(?:now\s+)?paying\b|\btask\s+order\b`,
      String.raw`(?<!\p{L})контракт(?!ник|ну\s+служб)\p{L}*|(?<!\p{L})угод\p{L}*|(?<!\p{L})договор\p{L}*|(?<!\p{L})договір\p{L}*|(?<!\p{L})сделк\p{L}*`,
      String.raw`(?<!\p{L})(?:замов|заказ)\p{L}*|(?<!\p{L})(?:закуп|придба|купу|купи|приобр)\p{L}*|(?<!\p{L})продаж\p{L}*`,
    ].join("|"),
  ),
  budget: re(
    [
      String.raw`\bbudget(?:s|ed|ary)?\b(?!\s+(?:support|gambit))|\bappropriat\w+\b|\ballocat(?:e|es|ed|ing|ion)\b|\bearmark\w*\b`,
      String.raw`\b(?:defen[cs]e|military)\s+(?:spending|investment\s+plan)\b|\bspending\s+(?:plan|bill|package)\b|\breconciliation\b`,
      String.raw`\bplans?\s+to\s+(?:invest|spend)\b|\bprocurement\s+funding\b|\badditional\s+funding\b|\bset(?:s|ting)?\s+aside\b|\bauthori[sz]es?\s+(?=[$€£\d])`,
      String.raw`\b(?:program(?:me)?|development|project)\s+(?:costs?|value|funding)\b|\bcosts?\s+of\s+the\s+program(?:me)?\b|\bfunding\s+(?:for|request)\b|\bcommitment\s+to\s+the\s+fund\b`,
      String.raw`(?<!\p{L})бюджет\p{L}*|(?<!\p{L})(?:виділ|выдел|асигн|ассигн|передбач)\p{L}*|(?<!\p{L})витрат\p{L}*|(?<!\p{L})расход\p{L}*`,
    ].join("|"),
  ),
  aid: re(
    [
      String.raw`\b(?:military|financial|security|defen[cs]e|humanitarian|macro-financial)\s+(?:aid|assistance|support)\b|\baid\b(?!e)|\bassistance\b`,
      String.raw`\bbudget(?:ary)?\s+support\b|\bin\s+support\s+for\b|\bsupport\s+package\b|\bdonat(?:es?|ing|ions?)\b|\bgift(?:s|ed)?\b|\bgrants?\b|\bloans?\b|\bWorld\s+Bank\b|\bfinancing\b|\bcrowdfund\w*\b`,
      String.raw`(?<!\p{L})допомо(?:га|ги|гу|гою|зі)(?!\p{L})|(?<!\p{L})благод[ії]йн\p{L}*|(?<!\p{L})помощ\p{L}*|(?<!\p{L})грант\p{L}*|(?<!\p{L})кредит\p{L}*|(?<!\p{L})пожертв\p{L}*|(?<!\p{L})донат\p{L}*|(?<!\p{L})волонтер\p{L}*`,
    ].join("|"),
  ),
  valuation: re(
    [
      String.raw`\bvaluation\b|\bvalu(?:es|ed|ing)\s+the\s+(?:company|business|firm)\b|\bequity\s+funding\b|\ball-cash\b|\bmarket\s+cap\w*\b|\bIPO\b|\bunicorn\b`,
      String.raw`\b(?:pre-?seed|seed|series\s+[A-F]|funding|financing|investment)\s+(?:funding\s+)?round\b|\bseries\s+[A-F]\b|\bseed\s+(?:funding|investments?)\b`,
      String.raw`\brais(?:e|ed|es|ing)\s+(?:\p{L}+\s+){0,3}(?=[$€£])|\bcash\s+offer\b|\btakeover\s+(?:bid|offer|of)\b|\bmerger\b|\bstealth\s+with\b`,
      String.raw`\b(?:acquir\w+|acquisition\s+of|buy\w*|bought)\b(?=[^.,;]{0,40}\b(?:maker|firm|company|manufacturer|start-?up|developer|stake|shares)\b(?!\s+(?:said|says)))`,
      String.raw`(?<!\p{L})інвестиц\p{L}*\s+раунд\p{L}*|(?<!\p{L})раунд\p{L}*|(?<!\p{L})оцін(?:к|ю)\p{L}*\s+компан\p{L}*`,
    ].join("|"),
  ),
  other: re(
    [
      // One piece, not a deal.
      String.raw`\b(?:each|apiece|per\s+(?:unit|piece|missile|drone|round|shot|share|copy|flight\s+hour|day|month|year))\b|(?<!\p{L})шт(?!\p{L})|\b(?:unit|flyaway)\s+(?:cost|price)\b`,
      // A company's own books.
      String.raw`\b(?:revenues?|net\s+(?:profit|loss|income)|quarterly\s+sales|dividend\w*|backlog)\b|(?<!\p{L})(?:вируч|выруч|прибут|прибыл)\p{L}*`,
      String.raw`\bsales\s+(?:rose|grew|jumped|climbed|increased|fell|declined|dropped)\b|\b(?:first|second|third|fourth)-quarter\s+sales\b`,
      String.raw`\bself-fund\w*|\bequity\b(?!\s+funding)|\bcommitment\s+to\s+(?:build|invest)\b|(?<!\p{L})(?:інвестува|инвестирова)\p{L}*`,
      // What one costs on average or at least, and what was lost with it.
      String.raw`\baverage\s+(?:price|cost)\b|\baverage\s+of\s+[$€£]|(?<!\b(?:contract|award|deal|order)\s+)\bstarts?\s+at\b`,
      // Not what a thing bought is for: "interceptors that destroy drones, worth ...".
      String.raw`(?<!\b(?:replac\w*|that|which|to|can|could|will|would)\s+)\bdestroy(?:s|ed|ing)?\b(?=(?:(?!\b(?:contract|award|deal|order))[^.;]){0,90}\bworth\b)`,
      // What a shop asks, not what a buyer agreed to.
      String.raw`\bvouchers?\b|\b(?:reduced|discounted|retail)\s+price\b`,
      String.raw`\b(?:is|will\s+be|are)\s+investing\b|\b(?:has|have)\s+(?:put|invested)\b|\binvestment\s+program(?:me)?\b`,
      // Losses, crime, fines.
      String.raw`\b(?:damages?|losses|lost|stolen|fraud\w*|fined?|bribe\w*|midterms)\b|(?<!\p{L})(?:збит|штраф)\p{L}*`,
    ].join("|"),
  ),
};

/** Words that settle the kind wherever in the sentence they stand. */
const SETTLES: readonly (readonly [Exclude<DealKind, "unstated">, RegExp])[] = [
  // A soldier signs a contract too: his pay is no deal. Nor is damage done, or a notice taken back.
  [
    "other",
    /\bposted\s+in\s+error\b|\bsign(?:ed|ing)?\s+(?:a\s+)?(?:new\s+)?military\s+contracts?\b|(?<!\p{L})подписавш\p{L}*\s+контракт|(?<!\p{L})(?:заключени|підписанн)\p{L}*\s+контракт|(?<!\p{L})(?:ущерб|довольстви)\p{L}*/iu,
  ],
  ["valuation", WORDS.valuation],
  ["aid", /\bbudget(?:ary)?\s+support\b|\bloans?\b(?=[^.]{0,30}[$€£\d])/iu],
];

/** How far before or after the amount a word may stand and still name it. */
const REACH = 160;

/**
 * The kind of a record, from the word nearest its amount in the sentence that states it. A specific
 * label the extraction gave ("Development cost", "Approved sale value") answers only when the quote
 * names nothing.
 */
export function dealKind(p: DealText): DealKind {
  if (isProductionFigure(p) || isWeight(p)) return "other";
  const at = amountSentence(p);
  const { label, quote } = dealQuote(p);
  const own = nearest(at?.sentence ?? quote, at?.from ?? 0, at?.to ?? 0);
  if (own) return own;
  if (label && !PLAIN_LABEL.test(label)) return nearest(label, 0, 0) ?? "unstated";
  return "unstated";
}

function nearest(text: string, from: number, to: number): DealKind | undefined {
  for (const [kind, words] of SETTLES) {
    words.lastIndex = 0;
    if (words.test(text)) return kind;
  }
  let best: { kind: DealKind; gap: number } | undefined;
  for (const [kind, words] of Object.entries(WORDS) as [DealKind, RegExp][])
    for (const m of text.matchAll(words)) {
      const end = m.index + m[0].length;
      const gap = m.index >= to ? m.index - to : from >= end ? from - end : 0;
      if (gap <= REACH && (!best || gap < best.gap)) best = { kind, gap };
    }
  return best?.kind;
}
