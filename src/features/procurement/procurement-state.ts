import type { Procurement } from "@/entities/procurement/types";
import { procurementHaystack } from "@/entities/procurement/presentation";
import { isProductionFigure } from "@/entities/procurement/display";
import { byFrequency } from "@/shared/ui/facets";

/**
 * Procurement search is URL state for the same reason the catalog's is: a buyer/currency view is
 * worth sharing, and refreshing must not throw it away. Values stay shallow strings; CSVs are
 * compact and the values (ISO2, ISO currency, buyer names) do not contain commas in practice.
 */
export interface ProcurementState {
  q: string;
  countries: string[];
  currencies: string[];
  buyers: string[];
  /** A catalog id from a dossier's "View contracts" link, or a system name from a pasted URL. */
  system: string;
  /** Include production rates and capacity figures, which are not deals and are left out. */
  production: boolean;
}

/** The supplier's country as the page shows it (display.ts), so a facet and a row agree. */
export type SupplierCountryOf = (procurement: Procurement) => string | undefined;

export interface ProcurementFacets {
  countries: string[];
  currencies: string[];
  buyers: string[];
}

const csv = (raw: unknown): string[] =>
  typeof raw === "string"
    ? [
        ...new Set(
          raw
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean),
        ),
      ]
    : [];

const join = (values: string[]) => values.join(",");

/** Validate a URL record into clean shallow params; unknown fields are dropped. */
export function parseProcurementSearchParams(s: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof s["q"] === "string" && s["q"].trim()) out["q"] = s["q"];
  for (const param of ["country", "currency", "buyer"] as const) {
    const values = csv(s[param]);
    if (values.length) out[param] = join(values);
  }
  if (typeof s["system"] === "string" && s["system"].trim()) out["system"] = s["system"];
  if (s["production"] === "1" || s["production"] === 1 || s["production"] === true)
    out["production"] = "1";
  return out;
}

export function fromProcurementSearchParams(p: Record<string, string>): ProcurementState {
  return {
    q: p["q"] ?? "",
    countries: csv(p["country"]),
    currencies: csv(p["currency"]),
    buyers: csv(p["buyer"]),
    system: p["system"] ?? "",
    production: p["production"] === "1",
  };
}

/** Only non-default values reach the URL. */
export function toProcurementSearchParams(state: ProcurementState): Record<string, string> {
  const out: Record<string, string> = {};
  if (state.q.trim()) out["q"] = state.q;
  if (state.countries.length) out["country"] = join(state.countries);
  if (state.currencies.length) out["currency"] = join(state.currencies);
  if (state.buyers.length) out["buyer"] = join(state.buyers);
  if (state.system) out["system"] = state.system;
  if (state.production) out["production"] = "1";
  return out;
}

export function procurementFacets(
  procurements: readonly Procurement[],
  countryOf: SupplierCountryOf = (p) => p.country,
): ProcurementFacets {
  return {
    countries: byFrequency(procurements.map((p) => countryOf(p) ?? "")),
    currencies: byFrequency(procurements.map((p) => p.currency)),
    buyers: byFrequency(procurements.map((p) => p.customer)),
  };
}

export function matchesProcurement(
  procurement: Procurement,
  state: ProcurementState,
  countryOf: SupplierCountryOf = (p) => p.country,
): boolean {
  // A production rate is not a deal: off unless asked for, and counted on the page.
  if (!state.production && isProductionFigure(procurement)) return false;
  if (state.countries.length && !state.countries.includes(countryOf(procurement) ?? ""))
    return false;
  if (state.currencies.length && !state.currencies.includes(procurement.currency ?? ""))
    return false;
  if (state.buyers.length && !state.buyers.includes(procurement.customer ?? "")) return false;
  if (state.system) {
    const wanted = state.system.toLowerCase();
    const names = (procurement.systemNames ?? []).map((name) => name.toLowerCase());
    if (
      !(procurement.systemIds ?? []).includes(state.system) &&
      !names.includes(wanted) &&
      !(procurement.product ?? "").toLowerCase().includes(wanted)
    )
      return false;
  }
  const q = state.q.trim().toLowerCase();
  return !q || procurementHaystack(procurement).includes(q);
}

/** Filter only; callers sort with `byNewestContract` so the ordering stays one policy. */
export function filterProcurements(
  procurements: readonly Procurement[],
  state: ProcurementState,
  countryOf?: SupplierCountryOf,
): Procurement[] {
  return procurements.filter((procurement) => matchesProcurement(procurement, state, countryOf));
}
