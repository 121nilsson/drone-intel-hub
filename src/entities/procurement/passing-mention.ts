import { amountSentence, dealQuote } from "./deal-kind";
import type { Procurement } from "./types";

/**
 * Where a deal's quote writes a system's name without the deal being about it. Read by hand on
 * 2026-12-29, 31 of 40 systems a quote named were what the money was for. Most of the rest were
 * named in one of the ways below: what is being replaced ("to design a Reaper replacement"), what
 * something is measured against ("fills the gap between PAC-3 MSE and THAAD"), what it is to work
 * with ("aircraft which will accompany the Army's Apache"), and another sum's system in a list of
 * sums ("$1.1 billion for LRASM, $967 million for JASSM-ER").
 *
 * The wordings are closed, and one not listed here counts as before. "Like" is not one: "multi-year
 * contracts like PAC-3" names what is bought. A name in a case form ("на заміну Шахедів") is found
 * without its place in the text (`mentionsName`), so these say nothing of it.
 */

/** Up to four words and an opening quotation mark, before the name; `reachesName` judges them. */
const UP_TO = String.raw`\s+((?:[^\s,;:()]+\s+){0,4})["'“«]?$`;

/**
 * Words that may stand between such a wording and the name: "to replace the Army's ageing M88", "the
 * MQ-9 Reaper". Any other word begins something else: "to replace Soviet launchers with Patriot",
 * "замінить С-300 на Patriot", "вместо С-300 купит Patriot" and "заменит С-300 новыми Patriot" buy
 * the Patriot.
 */
const FILLER =
  /^(?:the|its|their|an?|old(?:er)?|age?ing|existing|legacy|current|today['’]s|\p{L}+['’]s?|\p{L}+(?:их|ых|ої|ой|ого|ому)|(?:систем|комплекс|ракет|літак|самол[её]т|вертол|гелікоптер|танк|дрон|безпілотник|беспилотник)\p{L}*)$/iu;
const CAPITALISED = /^[\p{Lu}\p{N}][\p{L}\p{N}.'’-]*$/u;
const reachesName = (between: string) =>
  between
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => FILLER.test(w) || CAPITALISED.test(w));

/** Not "replaced by", which stands before what is bought. */
const REPLACES = new RegExp(
  String.raw`(?<!\p{L})(?:replac(?:e|es|ing)|replacements?\s+for|на\s+заміну|на\s+замену|замін(?:ить|ять|ити)|замен(?:ит|ят|ить))${UP_TO}`,
  "iu",
);
const ASIDE_BEFORE = [
  String.raw`(?<!\p{L})(?:successors?\s+to|alternatives?\s+to|rivals?\s+to|competitors?\s+to|instead\s+of|rather\s+than|unlike|compared\s+(?:to|with)|similar\s+to|beat(?:s|en|ing)?|copies\s+of|based\s+on|derived\s+from)${UP_TO}`,
  String.raw`(?<!\p{L})(?:accompan(?:y|ies|ied|ying)|escort(?:s|ed|ing)?|team(?:s|ed|ing)?\s+with|compatible\s+with|(?:fired|launched)\s+(?:from|by))${UP_TO}`,
  String.raw`(?<!\p{L})(?:замість|вместо|копі[їй]|копи[ийю]|аналог(?:а|у|и|ом|ів|ов|ами)?|порівняно\s+з|по\s+сравнению\s+с)${UP_TO}`,
].map((source) => new RegExp(source, "iu"));
const GAP_BETWEEN = /\bgaps?\s+between\s+(?:[^\s.;:]+\s+){0,6}["'“«]?$/iu;

/** Missiles that were given away are replaced by the same ones: "to replace Stingers sent to Ukraine". */
const GIVEN_AWAY =
  /^["'”»]?(?:,?\s+(?!with\b|by\b)[^\s.;:,]+){0,4},?\s+(?:that\s+were\s+|which\s+were\s+)?(?:sent|given|gave|donated|transferred|provided|supplied|delivered|shipped|used|fired|expended|переда\p{L}*|відправлен\p{L}*|отправлен\p{L}*|надан\p{L}*)(?!\p{L})/iu;
const GIVEN = /(?<!\p{L})(?:donated|переда|відправлен|отправлен|надан)/iu;

/** Right after the whole name: "the XM30 Bradley replacement" is an XM30. */
const ASIDE_AFTER =
  /^["'”»]?(?:['’]s)?(?:\s+(?:replacements?|successors?|alternatives?|rivals?|competitors?|killers?)(?!\p{L})|-(?:like|style|killer)(?!\p{L}))/iu;

/** "$1.1 billion for LRASM": a sum and what it is for. Not a range: "$50 million to $60 million". */
const SUM_FOR =
  /(?:US|A|C|AU|CA)?[$€£]\s?\d[\d.,]*(?:\s?(?:trillion|billion|million|thousand|bn|m|b|k)(?!\p{L}))?\s+(?:for|towards?|to(?!\s+(?:(?:about|around|nearly|almost|over|up\s+to|more\s+than|as\s+much\s+as|at\s+least)\s+)?(?:US|A|C|AU|CA)?[$€£]))(?!\p{L})/giu;

/** How much around a name is read. A post is a stranger's: never scan all that came before. */
const NEAR = 100;

/** Whether the name at `from`..`to` in the deal's quote, all of it, is one the deal is not about. */
export function asideIn(
  p: Pick<Procurement, "amount" | "notes">,
): (from: number, to: number) => boolean {
  const { quote } = dealQuote(p);
  const others = otherSums(p, quote);
  return (from, to) => {
    if (others.some((s) => from >= s.from && to <= s.to)) return true;
    const before = quote.slice(Math.max(0, from - NEAR), from);
    const after = quote.slice(to, to + NEAR);
    if (ASIDE_AFTER.test(after) || GAP_BETWEEN.test(before)) return true;
    const replaced = REPLACES.exec(before)?.[1];
    if (replaced !== undefined && reachesName(replaced))
      return !GIVEN.test(replaced) && !GIVEN_AWAY.test(after);
    return ASIDE_BEFORE.some((r) => {
      const between = r.exec(before)?.[1];
      return between !== undefined && reachesName(between);
    });
  };
}

/** The stretches of a list of sums that belong to another sum than the deal's. */
function otherSums(p: Pick<Procurement, "amount" | "notes">, quote: string) {
  const own = amountSentence(p);
  if (!own) return [];
  const start = own.at;
  const sums = [...own.sentence.matchAll(SUM_FOR)].map((m) => ({
    from: m.index,
    head: m.index + m[0].length,
  }));
  const mine = sums.findIndex((s) => s.from <= own.from && own.to <= s.head);
  if (mine < 0 || sums.length < 2) return [];
  return sums.flatMap((s, i) =>
    i === mine
      ? []
      : [
          {
            from: start + s.from,
            to: Math.min(quote.length, start + (sums[i + 1]?.from ?? own.sentence.length)),
          },
        ],
  );
}
