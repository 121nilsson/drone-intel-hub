import { countryCode } from "@/entities/normalization/country";
import { parseMoney } from "@/entities/normalization/currency";
import { formatMoneyText, moneyAmount } from "@/entities/normalization/money-format";
import { organizationKey } from "@/entities/drone/types";
import { organisationBasis, type OrganisationIndex } from "@/entities/drone/organisation-country";
import type { Procurement } from "./types";

/**
 * How a procurement record is read for the page. Pure helpers, so the page only lays them out and
 * a test can say what each one does: a production figure is not a deal, the supplier's country
 * is not the buyer's, the buyer cell is a name and not a paragraph, and a source is an outlet.
 */

// --- Production figures -------------------------------------------------------------------

/** The record's label is the spec label the figure was filed under: "Production rate: ...". */
const labelOf = (p: Pick<Procurement, "notes">): string => {
  const n = p.notes ?? "";
  const i = n.indexOf(":");
  return i > 0 && i < 80 ? n.slice(0, i) : "";
};

const PRODUCTION_LABEL =
  /\b(?:production|capacity|output|produced|throughput|rate)\b|виробництв|производств/i;
const DEAL_LABEL = /\b(?:contract|order|deal|grant|funding|award|investment|budget|price|value)\b/i;
const PER_PERIOD =
  /\b(?:per|a|each)\s+(?:month|year|week|day)\b|\/\s*(?:month|year|week|day)\b|\b(?:monthly|annual(?:ly)?)\b|на\s+(?:місяць|рік|добу)|в\s+(?:месяц|год|сутки)|щомісяця/i;

/**
 * A production rate, capacity or output figure: how much a maker turns out, not what a buyer
 * agreed to pay. The record has no kind of its own, so it is read from what the extraction left:
 * no money in the amount, and either a label that names production (and no contract, order or
 * price) or a per-period count. "$464.8 million" under "E-HEL production contract value" is a
 * deal; "300 units per month" under "Production rate" is not.
 */
export function isProductionFigure(
  p: Pick<Procurement, "amount" | "notes" | "customer" | "currency">,
): boolean {
  if (p.currency) return false;
  if (p.amount && parseMoney(p.amount)) return false;
  const label = labelOf(p);
  if (label && DEAL_LABEL.test(label)) return false;
  if (label && PRODUCTION_LABEL.test(label)) return true;
  return !!p.amount && PER_PERIOD.test(p.amount) && !p.customer;
}

// --- Supplier and buyer countries ---------------------------------------------------------

/** Demonyms and short forms a buyer is written with; countryCode only knows the country names. */
export const DEMONYM: Record<string, string> = {
  american: "US",
  ukrainian: "UA",
  russian: "RU",
  estonian: "EE",
  latvian: "LV",
  lithuanian: "LT",
  polish: "PL",
  german: "DE",
  french: "FR",
  british: "GB",
  italian: "IT",
  spanish: "ES",
  dutch: "NL",
  czech: "CZ",
  slovak: "SK",
  romanian: "RO",
  finnish: "FI",
  swedish: "SE",
  norwegian: "NO",
  danish: "DK",
  turkish: "TR",
  israeli: "IL",
  indian: "IN",
  japanese: "JP",
  korean: "KR",
  chinese: "CN",
  australian: "AU",
  canadian: "CA",
  indonesian: "ID",
  serbian: "RS",
  belgian: "BE",
  greek: "GR",
  bulgarian: "BG",
  hungarian: "HU",
  taiwanese: "TW",
  emirati: "AE",
  saudi: "SA",
};

const SHORT_FORMS = new Set(["US", "UK", "UA", "RU"]);

/** The country a buyer's own name states ("Estonian Ministry of Defence"), or undefined. */
export function buyerCountry(customer: string | undefined): string | undefined {
  const name = buyerName(customer);
  if (!name) return undefined;
  const words = name
    .replace(/[(),;]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4);
  for (let n = Math.min(3, words.length); n >= 1; n--)
    for (let i = 0; i + n <= words.length && i < 3; i++) {
      const w = words.slice(i, i + n).join(" ");
      const demonym = DEMONYM[w.toLowerCase()];
      if (demonym) return demonym;
      // A two-letter word is only a country when it is one of the short forms a buyer is written
      // with: "PT Len" is a company, not Portugal.
      if (w.length === 2 && !SHORT_FORMS.has(w)) continue;
      const code = countryCode(w);
      if (/^[A-Z]{2}$/.test(code)) return code;
    }
  return undefined;
}

/** Where the supplier is, and what that rests on: the catalogue's reading, else the report's. */
export interface SupplierCountry {
  country: string;
  /**
   * buyerOnly: the report's country is the buyer's and nothing else supports it. postOnly: it is a
   * system's in the same post. Neither is shown as the supplier's.
   */
  basis: "organisation" | "report" | "buyerOnly" | "postOnly";
  /** For an organisation: "from 27 of 30 systems". */
  detail?: string;
}

/** The names a company is written as: whole, before a bracket, and inside it ("CSG (Czechoslovak Group)"). */
export function companyNames(company: string): string[] {
  const full = company.trim();
  const before = full.replace(/\s*\(.*$/, "").trim();
  const inside = /\(([^)]+)\)/.exec(full)?.[1]?.trim();
  return [...new Set([full, before, inside].filter((n): n is string => !!n))];
}

/**
 * Whether the record's country is only that of the first system in its post. Until 2026-12-29 a
 * record filed with no company took it, and the company filled in afterwards kept it: SpaceX and
 * the Austrian government were Russian. The key still says what the record was filed with.
 */
const postsCountry = (p: Pick<Procurement, "countryRead" | "dedupeKey">): boolean =>
  !p.countryRead && !!p.dedupeKey?.includes("|unknown|");

/**
 * What the other records say about a company: the countries its records name where the country is
 * not the buyer's. A country the extractor gave for a supplier that is also the buyer's is the
 * post's country as often as the supplier's, so it counts only when another record of the same
 * company, with another buyer, gives it too.
 */
export type SupplierWitnesses = ReadonlyMap<string, ReadonlySet<string>>;

export function supplierWitnesses(procurements: readonly Procurement[]): SupplierWitnesses {
  const by = new Map<string, Set<string>>();
  for (const p of procurements) {
    if (postsCountry(p)) continue;
    const guess = p.country ? countryCode(p.country) : "";
    if (!/^[A-Z]{2}$/.test(guess) || guess === buyerCountry(p.customer)) continue;
    for (const name of companyNames(p.company)) {
      const key = organizationKey(name);
      if (key) by.set(key, (by.get(key) ?? new Set()).add(guess));
    }
  }
  return by;
}

/** Whether the country may be shown as the supplier's; the other two bases only say why not. */
export const supplierCountryStands = (
  c: SupplierCountry | undefined,
): c is SupplierCountry & { basis: "organisation" | "report" } =>
  c?.basis === "organisation" || c?.basis === "report";

/**
 * The supplier's country. An organisation the catalogue knows gives it (organisation-country.ts).
 * Otherwise the extractor's guess is shown as the report's, unless it is the buyer's own country
 * and no other record of the company gives it: the extractor answers with whichever country the
 * post is about, and CSG read EE because the buyer in that report was Estonia. That case is
 * returned as `buyerOnly`, not as the supplier's country.
 */
export function supplierCountry(
  p: Pick<Procurement, "company" | "country" | "customer" | "countryRead" | "dedupeKey">,
  orgs?: OrganisationIndex,
  witnesses?: SupplierWitnesses,
): SupplierCountry | undefined {
  if (orgs)
    for (const name of companyNames(p.company)) {
      const c = orgs.country(organizationKey(name));
      if (c) return { country: c.country, basis: "organisation", detail: organisationBasis(c) };
    }
  const guess = p.country ? countryCode(p.country) : "";
  if (!/^[A-Z]{2}$/.test(guess)) return undefined;
  if (postsCountry(p)) return { country: guess, basis: "postOnly" };
  if (guess !== buyerCountry(p.customer)) return { country: guess, basis: "report" };
  const corroborated = companyNames(p.company).some((n) =>
    witnesses?.get(organizationKey(n))?.has(guess),
  );
  return corroborated
    ? { country: guess, basis: "report" }
    : { country: guess, basis: "buyerOnly" };
}

// --- Buyer ----------------------------------------------------------------------------------

const BUYER_NAME_MAX = 90;
const BUYER_NOTE_MAX = 140;

/** The buyer's name: what comes before the first bracket, semicolon or dash. */
export function buyerName(customer: string | undefined): string {
  const c = (customer ?? "").trim();
  if (!c) return "";
  const cut = c.search(/\s*(?:\(|;|\s[—–-]\s)/);
  return (cut > 0 ? c.slice(0, cut) : c).trim();
}

/** The buyer cell: the name on the first line, the rest of the prose on a muted second line. */
export function splitBuyer(customer: string | undefined): { name: string; rest: string } {
  const c = (customer ?? "").trim();
  const name = buyerName(c);
  const rest = c
    .slice(name.length)
    .replace(/^[\s;—–-]+/, "")
    .trim();
  const cutAt = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
  return { name: cutAt(name, BUYER_NAME_MAX), rest: cutAt(rest, BUYER_NOTE_MAX) };
}

// --- Amount and source ----------------------------------------------------------------------

/**
 * A bare "pounds" is a weight: "a max gross takeoff weight of 987,000 pounds" was once filed as a
 * contract value in GBP. British money is written "£" or "pounds sterling", or in millions.
 */
const WEIGHT = /^([\d.,\s]*\d)\s*pounds?$/i;

/** An amount that is no money at all: such a record tells of no deal. */
export const isWeight = (p: Pick<Procurement, "amount">): boolean =>
  WEIGHT.test((p.amount ?? "").trim());

/**
 * The amount as the pages write money (money-format.ts), with the stored wording when it differs.
 * The notes hold the quote it was read from, which gives a bare figure its currency and an amount
 * an earlier reader cut ("$1" of "$16B") its size.
 */
export function presentAmount(p: Pick<Procurement, "amount" | "currency" | "notes">): {
  text: string;
  stored?: string;
} {
  const stored = (p.amount ?? "").trim();
  if (!stored) return { text: "" };
  const weight = WEIGHT.exec(stored)?.[1];
  const text = weight ? `${weight} lb` : formatMoneyText(stored, asAmount(p));
  return text === stored ? { text } : { text, stored };
}

const asAmount = (p: Pick<Procurement, "currency" | "notes">) => ({
  currency: p.currency,
  evidence: p.notes,
  amount: true,
});

/** The amount the page shows, unrounded: two deals of one report may round to the same text. */
export function dealAmount(p: Pick<Procurement, "amount" | "currency" | "notes">) {
  const stored = (p.amount ?? "").trim();
  return stored && !isWeight(p) ? moneyAmount(stored, asAmount(p)) : undefined;
}

const decode = (u: string) => u.replace(/&#0*38;|&amp;/g, "&");

/**
 * The outlet's name and the address it links to. The stored `source` is "Outlet · https://..."
 * for most records and a bare address for some: the address is never the text, the host stands
 * in for an outlet that was not named.
 */
export function procurementSource(p: Pick<Procurement, "source" | "sourceUrl">): {
  name: string;
  href?: string;
} {
  const raw = (p.source ?? "").trim();
  const m = /^(.*?)\s*[·|]\s*(https?:\/\/\S+)\s*$/.exec(raw);
  const name = m ? m[1]!.trim() : raw;
  const embedded = m ? m[2] : /^https?:\/\//i.test(raw) ? raw : undefined;
  const href = decode(embedded ?? p.sourceUrl ?? "") || undefined;
  if (name && !/^https?:\/\//i.test(name)) return { name, ...(href ? { href } : {}) };
  const host = (() => {
    try {
      return new URL(href ?? name).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  })();
  return { name: host || "source", ...(href ? { href } : {}) };
}
