import type { NameOf } from "@/entities/drone/types";
import { buyersOf, isBuyerKey } from "@/entities/procurement/buyer-key";
import { DEAL_KINDS, type DealKind } from "@/entities/procurement/deal-kind";
import type { DealStage } from "@/entities/procurement/deal-facts";
import { dealBuyers, type Deal } from "@/entities/procurement/deals";
import { dealAmount } from "@/entities/procurement/display";
import { procurementHaystack, quotesProduct } from "@/entities/procurement/presentation";
import type { Procurement } from "@/entities/procurement/types";
import { byFrequency } from "@/shared/ui/facets";

/** What the page lists at a time: one kind of sum, or the contracts that lack a party. */
export type DealTab = DealKind | "incomplete";
export const DEAL_TABS: readonly DealTab[] = [...DEAL_KINDS, "incomplete"];

/** The tabs whose rows are contracts, with a supplier and a buyer. */
export const isParties = (tab: DealTab) => tab === "contract" || tab === "incomplete";

/** The sums a list can start at, in the currency of each deal: no rate is stored to compare by. */
export const AMOUNTS_FROM = ["1000000", "10000000", "100000000", "1000000000"] as const;

const STAGES: readonly DealStage[] = ["signed", "open"];

/**
 * Procurement search is URL state for the same reason the catalog's is: a buyer/currency view is
 * worth sharing, and refreshing must not throw it away. Values stay shallow strings; CSVs are
 * compact and the values (ISO2, ISO currency, buyer keys, years) do not contain commas.
 */
export interface ProcurementState {
  tab: DealTab;
  q: string;
  countries: string[];
  currencies: string[];
  /** Buyer keys (buyer-key.ts), or a buyer's name from a link made before there were keys. */
  buyers: string[];
  years: string[];
  /** The least amount, one of AMOUNTS_FROM, or "" for any. */
  from: string;
  stages: string[];
  /** A catalog id from a dossier's "View contracts" link, or a system name from a pasted URL. */
  system: string;
}

/** What the page reads about a deal that the deal itself does not hold. */
export interface DealReading {
  /** The supplier's country as the page shows it (display.ts), so a facet and a row agree. */
  country: (p: Procurement) => string | undefined;
  /** When the report was published. */
  reportedAt: (p: Procurement) => string | undefined;
  /** Whether a record is of the wanted system, for a page that knows its other names and entries. */
  ofSystem?: ((p: Procurement) => boolean) | undefined;
  /** What the page calls a system, for the search. */
  nameOf?: NameOf | undefined;
}

const PLAIN: DealReading = {
  country: (p) => p.country,
  reportedAt: (p) => p.announcedAt ?? p.createdAt,
};

export interface ProcurementFacets {
  countries: string[];
  currencies: string[];
  buyers: string[];
  years: string[];
}

const csv = (raw: unknown): string[] =>
  typeof raw === "string" || typeof raw === "number"
    ? [
        ...new Set(
          String(raw)
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean),
        ),
      ]
    : [];

const join = (values: string[]) => values.join(",");

const LISTS = {
  country: "countries",
  currency: "currencies",
  buyer: "buyers",
  year: "years",
  status: "stages",
} as const;
const LIST_PARAMS = Object.keys(LISTS) as (keyof typeof LISTS)[];

/** Validate a URL record into clean shallow params; unknown fields are dropped. */
export function parseProcurementSearchParams(s: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  // Links from before the page had kinds: production figures were a switch of their own.
  const type = ["1", 1, true].includes(s["production"] as never) ? "other" : s["type"];
  if (type !== "contract" && DEAL_TABS.includes(type as DealTab)) out["type"] = type as string;
  if (typeof s["q"] === "string" && s["q"].trim()) out["q"] = s["q"];
  for (const param of LIST_PARAMS) {
    const values = csv(s[param]).filter(
      (v) => param !== "status" || STAGES.includes(v as DealStage),
    );
    if (values.length) out[param] = join(values);
  }
  const from = String(s["from"] ?? "");
  if ((AMOUNTS_FROM as readonly string[]).includes(from)) out["from"] = from;
  if (typeof s["system"] === "string" && s["system"].trim()) out["system"] = s["system"];
  return out;
}

export function fromProcurementSearchParams(p: Record<string, string>): ProcurementState {
  return {
    tab: DEAL_TABS.find((t) => t === p["type"]) ?? "contract",
    q: p["q"] ?? "",
    countries: csv(p["country"]),
    currencies: csv(p["currency"]),
    buyers: csv(p["buyer"]),
    years: csv(p["year"]),
    from: p["from"] ?? "",
    stages: csv(p["status"]),
    system: p["system"] ?? "",
  };
}

/** Only non-default values reach the URL. */
export function toProcurementSearchParams(state: ProcurementState): Record<string, string> {
  const out: Record<string, string> = {};
  if (state.tab !== "contract") out["type"] = state.tab;
  if (state.q.trim()) out["q"] = state.q;
  for (const param of LIST_PARAMS)
    if (state[LISTS[param]].length) out[param] = join(state[LISTS[param]]);
  if (state.from) out["from"] = state.from;
  if (state.system) out["system"] = state.system;
  return out;
}

export const tabOf = (d: Deal): DealTab => (d.incomplete ? "incomplete" : d.kind);

/** The year a deal is listed under: when it was made, else when it was reported. */
export const dealYear = (d: Deal, read: DealReading = PLAIN): string =>
  (d.agreedAt ?? read.reportedAt(d.contract) ?? d.contract.createdAt).slice(0, 4);

const buyerKeys = (d: Deal): string[] => [
  ...new Set(d.records.flatMap((p) => dealBuyers(p).map((b) => b.key))),
];

/** Each buyer's key and the name most reports write it with. */
export function buyerNames(all: readonly Deal[]): ReadonlyMap<string, string> {
  const names = new Map<string, string[]>();
  for (const b of all.flatMap((d) => d.records.flatMap(dealBuyers)))
    names.set(b.key, [...(names.get(b.key) ?? []), b.name]);
  return new Map([...names].map(([key, written]) => [key, byFrequency(written)[0]!]));
}

export function procurementFacets(
  all: readonly Deal[],
  read: DealReading = PLAIN,
): ProcurementFacets {
  return {
    countries: byFrequency(all.map((d) => read.country(d.contract))),
    currencies: byFrequency(all.map((d) => dealAmount(d.contract)?.currency)),
    buyers: byFrequency(all.flatMap(buyerKeys)),
    years: byFrequency(all.map((d) => dealYear(d, read))).sort((a, b) => b.localeCompare(a)),
  };
}

const namesSystem = (p: Procurement, wanted: string) =>
  (p.systemIds ?? []).includes(wanted) ||
  (p.systemNames ?? []).some((name) => name.toLowerCase() === wanted.toLowerCase()) ||
  ((p.product ?? "").toLowerCase().includes(wanted.toLowerCase()) &&
    (p.product!.trim().toLowerCase() !== wanted.trim().toLowerCase() || quotesProduct(p)));

/** Whether a deal passes every filter but the tab, so each tab can say how many it holds. */
export function matchesDeal(d: Deal, state: ProcurementState, read: DealReading = PLAIN): boolean {
  const c = d.contract;
  const sum = dealAmount(c);
  const oneOf = (wanted: readonly string[], has: readonly (string | undefined)[]) =>
    !wanted.length || has.some((v) => v !== undefined && wanted.includes(v));
  if (!oneOf(state.countries, [read.country(c)])) return false;
  if (!oneOf(state.currencies, [sum?.currency])) return false;
  if (!oneOf(state.buyers.map(asBuyerKey), buyerKeys(d))) return false;
  if (!oneOf(state.years, [dealYear(d, read)])) return false;
  if (!oneOf(state.stages, [d.stage])) return false;
  if (state.from && !(sum && sum.amount >= Number(state.from))) return false;
  if (
    state.system &&
    !d.records.some((p) => namesSystem(p, state.system) || (read.ofSystem?.(p) ?? false))
  )
    return false;
  const q = state.q.trim().toLowerCase();
  const found = (p: Procurement) =>
    procurementHaystack(p, read.country(p)).includes(q) ||
    !!(p.systemIds ?? []).some((id) => read.nameOf?.({ id, name: "" }).toLowerCase().includes(q));
  return !q || d.records.some(found);
}

/** A key as it is, and a buyer's name from an older link as its key. */
export function asBuyerKey(value: string): string {
  return isBuyerKey(value) ? value : (buyersOf(value)[0]?.key ?? value);
}
