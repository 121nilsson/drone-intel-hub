import { componentKey } from "./component-key";
import { readingsOf, reportsOf } from "./observation-sources";
import type { SupplyComponent } from "./types";

/** That a system had a part, in the past tense: "used", "was fitted with". */
const HAD =
  "(?:used|carried|had|relied on|included|(?:was|were) (?:equipped|fitted) with)\\s+(?:an?\\s+)?";
/** Up to the part's name and on from it, as a pair: both must hold. */
const WORDINGS: readonly (readonly [RegExp, RegExp])[] = [
  // "at one point, Starlink-based real-time control"
  [/(?<!\p{L})at one point,?\s+$/iu, /^-based(?!\p{L})/iu],
  [new RegExp(`(?<!\\p{L})at one point,?\\s+(?:it\\s+)?${HAD}$`, "iu"), /^(?=\s*(?:[.,;)]|$))/u],
  [new RegExp(`(?<!\\p{L})${HAD}$`, "iu"), /^\s+at one point(?=\s*(?:[.,;)]|$))/iu],
  [
    /(?<!\p{L})no longer (?:uses?|carr(?:y|ies)|relies on)\s+(?:an?\s+)?$/iu,
    /^(?=\s*(?:[.;)]|$))/u,
  ],
  // "the XILINX Kintex-7 chip (originally made in the US) has been swapped for a microchip from …"
  [
    /^/u,
    /^(?:\s*\([^()]*\))?\s+(?:has|have)\s+(?:since\s+)?been\s+(?:swapped for|replaced (?:by|with))(?!\p{L})/iu,
  ],
  [/^/u, /^\s+use\s+has\s+(?:since\s+)?been\s+(?:halted|discontinued)(?!\p{L})/iu],
];
/** The quote may take back, doubt or limit what it says of the part. */
const HEDGED =
  /(?<!\p{L})(?:not|never|nor|false|den(?:y|ies|ied)|consider(?:ed|ing)?|plan(?:s|ned)?|propos(?:ed|al)|will|would|may|might|could|if|unless|but|except|still|again|now|today|same|some|then|new|newer|upgraded|lost|over|temporar(?:y|ily)|allegedly|reportedly)(?!\p{L})/iu;
/** Only one sample, version or user of the system is spoken of. */
const PARTIAL =
  /(?<!\p{L})(?:one(?! point)|example|sample|captured|crash(?:ed)?|variant|version|model|export|brigade|regiment|battalion|unit|crew)s?(?!\p{L})/iu;

/**
 * Whether a quote says that a system had the part and no more than that. Kyiv Post says the Geran-2
 * had "at one point, Starlink-based real-time control", and a page that lists the part without a word
 * on when reads as if Russia had it today.
 *
 * Marking a part that is still in use is worse than missing one, so only closed wordings next to the
 * part's own whole name count, in a quote that names it once and hedges nothing. The name must be a
 * proper one as the quote writes it: "the engine has been replaced by a Chinese engine" leaves an
 * engine. That a part is not marked is no sign that it is still used. Of 849 stored readings it marks
 * 3 (2026-12-30), all three right when read.
 */
export function saysEarlier(part: string, quote: string | undefined): boolean {
  const name = part.replace(/\s*\([^()]*\)/g, "").trim();
  if (!name || !quote || HEDGED.test(quote) || PARTIAL.test(quote)) return false;
  const pieces = quote.toLowerCase().split(name.toLowerCase());
  if (pieces.length !== 2) return false;
  const before = quote.slice(0, pieces[0]!.length);
  const written = quote.slice(before.length, before.length + name.length);
  const after = quote.slice(before.length + name.length);
  if (/[\p{L}\p{N}-]$/u.test(before) || /^[\p{L}\p{N}]/u.test(after)) return false;
  // Another system may be the one spoken of: "In the Geran-3, the MD-550 has been replaced by …".
  if (/\p{N}/u.test(before)) return false;
  // A capital that only opens the sentence makes no proper name.
  const opens = /(?:^|[.!?])\s*$/u.test(before);
  if (!/[\p{Lu}\p{N}]/u.test(opens ? written.slice(1) : written)) return false;
  return WORDINGS.some(([to, from]) => to.test(before) && from.test(after));
}

/** Whether every report of a part on its system, on whichever row it stands, says only that it had it. */
export function onlyEarlier(components: readonly SupplyComponent[], row: SupplyComponent): boolean {
  const key = componentKey(row);
  return components
    .filter((c) => c === row || componentKey(c) === key)
    .flatMap((c) => reportsOf(readingsOf(c)))
    .every((r) => saysEarlier(r.part, r.evidence));
}
