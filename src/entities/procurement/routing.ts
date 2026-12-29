import type { Drone, Extraction, ExtractedSpec, SpecAttribute } from "@/entities/drone/types";
import { isWeight } from "@/entities/procurement/display";
import type { Procurement } from "@/entities/procurement/types";
import { parseMoney } from "@/entities/normalization/currency";
import { countryCode } from "@/entities/normalization/country";
import {
  entryNamer,
  entryRef,
  headlineOf,
  linkedSystems,
  nameToStore,
  type SystemRef,
} from "./linking";

/**
 * Financial / programme keys are deal facts, not hardware specs. They are moved out of
 * drone specs at the pipeline boundary (heuristic and AI output alike) and become
 * procurement records, so consensus never treats "$2 billion" as a property of a drone.
 */
const FINANCIAL_KEY =
  /(?:^|_)(?:contract|order|package|deal|delivery|batch|advance|fast_track|total|development|operating|sustainment|programme|program|associated)_?(?:value|cost|funding|amount|commitment|investment|budget|ceiling|price)|^(?:contract|order|package)value|^price_total$|funding|investment|production_(?:rate|volume)|_(?:funding|budget)$/i;

/**
 * A deal figure the model filed under a price key: "Funding amount", "Sales value" and
 * "Contract value" all arrived as `unit_price`, and would have read as what one unit costs.
 */
const FINANCIAL_LABEL =
  /\b(?:contract|order|deal|sales|programme|program|package)\s+(?:value|ceiling|amount|total)\b|\bfunding\b|\bbudget\b|\btotal\s+(?:price|cost|value)\b|\bgrant\b/i;

export function isFinancialSpecKey(key: string): boolean {
  const k = key
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase();
  if (k === "unit_cost") return false;
  return FINANCIAL_KEY.test(k);
}

/** A deal figure by its key or by what its label says it is. */
export function isFinancialSpec(spec: { key: string; label?: string }): boolean {
  return isFinancialSpecKey(spec.key) || FINANCIAL_LABEL.test(spec.label ?? "");
}

const PRICE_KEY =
  /^(?:unit_)?(?:price|cost)$|^(?:unit_price|unit_cost|price_per_unit|cost_per_unit)$/;
/** The sentence speaks of a deal: "US approves $2.1 billion Patriot missile sale". */
const DEAL_CUE =
  /\b(?:sales?|deals?|contracts?|packages?|agreements?|purchases?|procurement|aid)\b|продаж|угод|контракт|пакет|закупів|закупк|сделк|договор/iu;
/** ...unless it also prices one unit: "at $4 million each", "per missile", "за штуку". */
const PER_UNIT_CUE =
  /\b(?:each|apiece|per\s+(?:unit|piece|missile|drone|round|system|interceptor|launcher|copy))\b|за\s+(?:одиницю|штуку|одну|один)|кожн|кажд|(?<!\p{L})шт(?!\p{L})/iu;

/**
 * A figure filed as what one unit costs, whose own sentence prices a deal instead and never a
 * unit: a sale total read as a unit price. Judged per claim, from its evidence, because the same
 * attribute also holds real unit prices.
 */
export function isDealFigure(spec: { key: string; evidence?: string }): boolean {
  if (!PRICE_KEY.test(spec.key.trim().toLowerCase())) return false;
  const text = spec.evidence ?? "";
  return DEAL_CUE.test(text) && !PER_UNIT_CUE.test(text);
}

export interface RoutedExtraction {
  extraction: Extraction;
  financial: ExtractedSpec[];
}

/** Splits financial specs out of an extraction (including per-system slices). Pure. */
export function splitFinancialSpecs(extraction: Extraction): RoutedExtraction {
  const financial: ExtractedSpec[] = [];
  const keep = (specs: ExtractedSpec[]) =>
    specs.filter((s) => {
      if (!isFinancialSpec(s) && !isDealFigure(s)) return true;
      financial.push(s);
      return false;
    });
  const specs = keep(extraction.specs);
  const systemExtractions = extraction.systemExtractions?.map((s) => ({
    ...s,
    specs: keep(s.specs),
  }));
  const seen = new Set<string>();
  const unique = financial.filter((s) => {
    const t = `${s.key}|${String(s.value)}|${s.evidence ?? ""}`;
    if (seen.has(t)) return false;
    seen.add(t);
    return true;
  });
  return {
    extraction: { ...extraction, specs, ...(systemExtractions ? { systemExtractions } : {}) },
    financial: unique,
  };
}

/** Context that belongs to the post, not to any one financial claim inside it. */
export interface ProcurementContext {
  sourceId?: string;
  publishedAt?: string;
  /** The post itself, for its headline: what a deal is about when its sentence names no system. */
  post?: string;
  /** The catalogue as readers see it: whose names count, and what else the headline may name. */
  catalog?: readonly Drone[];
}

const unique = (values: (string | undefined)[]): string[] => [
  ...new Set(values.map((v) => v?.trim()).filter((v): v is string => Boolean(v))),
];

const isoDate = (value: string | undefined): string | undefined => {
  if (!value) return undefined;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
};

/** The supplier country should be an ISO2 code; a model's longer answer is not a country badge. */
const isoCountry = (value: string | undefined): string | undefined => {
  const code = value ? countryCode(value) : undefined;
  return code && /^[A-Z]{2}$/.test(code) ? code : undefined;
};

/**
 * Content identity of a contract. A re-analysis of the same post produces a new document id, but
 * the same source claim and figure, so the repository can skip the duplicate instead of growing
 * one procurement row per pipeline run.
 */
export function procurementDedupeKey(
  p: Pick<Procurement, "source" | "sourceId" | "sourceUrl" | "amount" | "company" | "notes">,
): string {
  return [p.sourceId ?? p.sourceUrl ?? p.source, p.amount ?? "", p.company, p.notes ?? ""]
    .map((part) => part.trim().replace(/\s+/g, " ").toLowerCase())
    .join("|");
}

/** One procurement record per distinct financial claim. */
export function procurementsFrom(
  financial: ExtractedSpec[],
  extraction: Extraction,
  source: string,
  url?: string,
  context: ProcurementContext = {},
): Procurement[] {
  const now = new Date().toISOString();
  const announcedAt = isoDate(context.publishedAt);
  const catalog = context.catalog ?? [];
  const read: { name: string; matchId?: string | undefined; aliases?: string[] }[] = [
    ...(extraction.name
      ? [{ name: extraction.name, matchId: extraction.matchId, aliases: extraction.aliases }]
      : []),
    ...(extraction.systemExtractions ?? []),
    ...(extraction.systems ?? []).map((x) => ({ name: x.name, matchId: x.matchId })),
  ];
  // One system is often read twice, once with its id and once without: they are the same one.
  const withId = read.flatMap((x): SystemRef[] => {
    if (!x.matchId) return [];
    const entry = catalog.find((d) => d.id === x.matchId);
    return [entry ? entryRef(entry, x.name) : { name: x.name, id: x.matchId }];
  });
  const entryNamed = entryNamer(catalog);
  const systems = read.map(({ name, matchId, aliases }): SystemRef => {
    const twin = withId.find((s) => (matchId ? s.id === matchId : s.name === name));
    const entry = twin?.entry ?? (matchId ? undefined : entryNamed(name, withId));
    if (entry) return entryRef(entry, name);
    const id = matchId ?? twin?.id;
    return { name, ...(aliases ? { aliases } : {}), ...(id ? { id } : {}) };
  });
  const pool = [...catalog.map((d) => entryRef(d)), ...systems.filter((s) => !s.entry)];
  const headline = context.post ? headlineOf(context.post) : undefined;
  return financial.flatMap((s) => {
    const amount = String(s.value) + (s.unit ? ` ${s.unit}` : "");
    // "Carrying a 2,800 pound payload" was filed as a contract of 2,800 pounds.
    if (isWeight({ amount })) return [];
    const money = parseMoney(amount);
    const notes = `${s.label}${s.evidence ? `: ${s.evidence}` : ""}`.slice(0, 1000);
    const base = {
      company: extraction.manufacturer ?? "Unknown",
      // `origin` is where the post's first system is from, so it is its maker's country and nobody
      // else's. With no maker read it was kept for whichever company was filled in later: Hadrian,
      // which builds for the U.S. Navy, became Ukrainian. "??" is the extractor's unknown sentinel;
      // a badge should show nothing rather than "XX".
      country: (extraction.manufacturer && isoCountry(extraction.origin)) || "",
      amount,
      source,
      notes,
      ...(context.sourceId ? { sourceId: context.sourceId } : {}),
      ...(url ? { sourceUrl: url } : {}),
    };
    const { systems: linked, linkedBy } = linkedSystems(base, headline, systems, pool);
    const words = (linkedBy ? headline : s.evidence) ?? "";
    const systemNames = unique(linked.map((x) => nameToStore(x, words)));
    const systemIds = unique(linked.map((x) => x.id));
    const product = systemNames.join(", ");
    return {
      id: crypto.randomUUID(),
      ...base,
      ...(money ? { currency: money.currency } : {}),
      ...(product ? { product } : {}),
      ...(systemIds.length ? { systemIds } : {}),
      ...(systemNames.length ? { systemNames } : {}),
      ...(linkedBy ? { linkedBy } : {}),
      ...(announcedAt ? { announcedAt } : {}),
      dedupeKey: procurementDedupeKey(base),
      createdAt: now,
    };
  });
}

/**
 * Fill the metadata a deterministic pass cannot know (buyer, programme, announcement date) from
 * the procurement extractor. Only blanks are filled: the source claim's amount, company and
 * evidence stay exactly as routed, and a later re-analysis cannot replace them with model prose.
 */
export function enrichProcurement(record: Procurement, extracted: Procurement): Procurement {
  const next = { ...record };
  if ((!next.company || next.company === "Unknown") && extracted.company) {
    next.company = extracted.company.trim();
  }
  if (!next.country) {
    const country = isoCountry(extracted.country);
    if (country) Object.assign(next, { country, countryRead: true });
  }
  if (!next.customer && extracted.customer) next.customer = extracted.customer.trim();
  if (!next.program && extracted.program) next.program = extracted.program.trim();
  if (!next.product && extracted.product) next.product = extracted.product.trim();
  if (!next.amount && extracted.amount) {
    next.amount = extracted.amount.trim();
    if (!next.currency && extracted.currency) next.currency = extracted.currency.trim();
  }
  if (!next.announcedAt) {
    const announcedAt = isoDate(extracted.announcedAt);
    if (announcedAt) next.announcedAt = announcedAt;
  }
  if (!next.notes && extracted.notes) next.notes = extracted.notes.trim();
  return next;
}

/**
 * Procurement records for a deal figure that was stored as a spec before routing existed (or
 * before its label was understood as one). Each claim is one record, built the way ingestion
 * builds them, so a claim the pipeline already routed has the same dedupe key and is skipped.
 */
export function procurementsFromStoredSpec(
  drone: Pick<Drone, "id" | "name" | "manufacturer" | "origin">,
  spec: SpecAttribute,
  now = new Date().toISOString(),
): Procurement[] {
  return spec.claims.flatMap((c) => {
    const amount = String(c.value) + (spec.unit ? ` ${spec.unit}` : "");
    if (isWeight({ amount })) return [];
    const money = parseMoney(amount);
    const base = {
      company: drone.manufacturer ?? "Unknown",
      country: isoCountry(drone.origin) ?? "",
      amount,
      source: c.source,
      notes: `${spec.label}${c.evidence ? `: ${c.evidence}` : ""}`.slice(0, 1000),
      ...(c.sourceId ? { sourceId: c.sourceId } : {}),
    };
    return {
      id: crypto.randomUUID(),
      ...base,
      ...(money ? { currency: money.currency } : {}),
      product: drone.name,
      systemIds: [drone.id],
      systemNames: [drone.name],
      dedupeKey: procurementDedupeKey(base),
      createdAt: now,
    };
  });
}
