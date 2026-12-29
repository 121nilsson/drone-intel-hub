import type { Drone } from "@/entities/drone/types";
import { dealQuote } from "./deal-kind";
import { presentAmount } from "./display";
import { hasName, namedIn } from "./linking";
import { asideIn } from "./passing-mention";
import type { Procurement } from "./types";

export interface ProcurementSystemRef {
  id?: string;
  name: string;
}

/**
 * Whether the deal's own text has its `product`. A model fills that field from the whole post, so
 * where it is a system's name it may be one the deal's sentence does not mention, or mentions only
 * in passing ("a Reaper replacement").
 */
export const quotesProduct = (p: Procurement): boolean => {
  if (!p.product) return false;
  const named = [{ name: p.product }];
  const { quote } = dealQuote(p);
  return namedIn(quote, named).length
    ? namedIn(quote, named, asideIn(p)).length > 0
    : namedIn(p.notes ?? "", named).length > 0;
};

const isSystemName = (value: string, drones: readonly Drone[]): boolean => {
  const name = value.trim().toLowerCase();
  return drones.some(
    (d) => d.name.toLowerCase() === name || d.aliases.some((a) => a.toLowerCase() === name),
  );
};

/**
 * The systems a contract names, resolved against the catalog when possible. `systemNames` keeps
 * names a match could not resolve, so the record never looks unattributed just because a system
 * is missing from the catalog.
 */
export function procurementSystemRefs(
  procurement: Procurement,
  drones: readonly Drone[] = [],
): ProcurementSystemRef[] {
  const names = procurement.systemNames ?? [];
  const ids = procurement.systemIds ?? [];
  const refs: ProcurementSystemRef[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const drone = drones.find((d) => d.id === id || d.viewOf?.includes(id));
    if (!drone || seen.has(drone.id)) continue;
    seen.add(drone.id);
    refs.push({ id: drone.id, name: drone.name });
  }
  // A name of an entry found by its id is that one's, also where another has it too.
  const byId = drones.filter((d) => seen.has(d.id));
  for (const name of names) {
    if (byId.some((d) => hasName(d, name))) continue;
    const drone = drones.find(
      (d) =>
        d.name.toLowerCase() === name.trim().toLowerCase() ||
        d.aliases.some((a) => a.toLowerCase() === name.trim().toLowerCase()),
    );
    if (drone) {
      if (seen.has(drone.id)) continue;
      seen.add(drone.id);
      refs.push({ id: drone.id, name: drone.name });
    } else {
      refs.push({ name });
    }
  }
  const product = procurement.product;
  if (!refs.length && product && !(isSystemName(product, drones) && !quotesProduct(procurement)))
    refs.push({ name: product });
  return refs;
}

/** What the mark on a deal linked by its report's headline says (linking.ts). */
export const LINKED_BY_HEADLINE =
  "The sentence with the amount names no system. The report's headline names this one and no other.";

/** Announcement date when the report gives one, otherwise when the record entered the catalog. */
export function procurementDate(procurement: Procurement): string {
  return procurement.announcedAt ?? procurement.createdAt;
}

/** Stable day for display; an unparseable date is shown as written instead of as "Invalid Date". */
export function procurementDay(procurement: Procurement): string {
  const raw = procurementDate(procurement);
  const time = Date.parse(raw);
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : raw.slice(0, 10);
}

/**
 * The text a procurement search reads. The amount is in it both as shown and as stored; the country
 * is the one the row shows, which the caller weighs (display.ts `supplierCountry`).
 */
export function procurementHaystack(procurement: Procurement, country?: string): string {
  return [
    procurement.company,
    country,
    presentAmount(procurement).text,
    procurement.amount,
    procurement.currency,
    procurement.program,
    procurement.product,
    procurement.customer,
    procurement.source,
    procurement.notes,
    ...(procurement.systemNames ?? []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}
