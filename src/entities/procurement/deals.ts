import { organizationKey } from "@/entities/drone/types";
import { finish } from "@/lib/steps";
import { buyersOf, type Buyer } from "./buyer-key";
import { dealKind, type DealKind } from "./deal-kind";
import { agreedAt, dealQuantity, dealStage, deliveryYear, type DealStage } from "./deal-facts";
import { companyNames, dealAmount, isWeight, procurementSource } from "./display";
import { mentions } from "./linking";
import { byNewestContract } from "./match";
import { isUnknown, sameDealSteps } from "./same-deal";
import type { Procurement } from "./types";

/** One deal as the page shows it: the record that says most, and what the reports say about it. */
export interface Deal {
  /** The most complete record; the page's row, its link and its quote. */
  contract: Procurement;
  /** Every record of the deal, `contract` included. */
  records: Procurement[];
  /** Different outlets that reported it. */
  outlets: number;
  kind: DealKind;
  /** A contract whose supplier or buyer no report states. Other kinds need no two parties. */
  incomplete: boolean;
  /** What the newest report that says either way says; a possible sale may be signed since. */
  stage?: DealStage | undefined;
  quantity?: number | undefined;
  deliveryYear?: number | undefined;
  /** "2018-03" or "2018", where the quote dates the deal; most quotes do not. */
  agreedAt?: string | undefined;
}

/** Two reports round one sum differently ("$22.9 billion", "$23 billion"). */
const SAME_SUM = 0.01;

const suppliers = (p: Pick<Procurement, "company">) =>
  isUnknown(p.company) ? [] : companyNames(p.company).map(organizationKey).filter(Boolean);
const systems = (p: Procurement) => [
  ...(p.systemIds ?? []),
  ...(p.systemNames ?? []).map((n) => n.trim().toLowerCase()),
];
/** "PAC-3" and "PAC-3 MSE" may be one system told in two ways. */
const sameSystem = (a: readonly string[], b: readonly string[]) =>
  a.some((x) => b.some((y) => x === y || mentions(x, y) || mentions(y, x)));
const meet = (a: readonly string[], b: readonly string[]) => a.some((x) => b.includes(x));

/**
 * The buyers a record names, without its own supplier: "Lockheed Martin" buying from Lockheed
 * Martin is a reading of a sentence that names one party.
 */
export function dealBuyers(p: Pick<Procurement, "company" | "customer">): Buyer[] {
  const own = suppliers(p);
  return buyersOf(p.customer).filter((b) => !meet(companyNames(b.name).map(organizationKey), own));
}

/**
 * Whether two records tell of one deal: the same kind of sum in the same currency, no two suppliers
 * that differ, and a supplier, buyer or system in common that a differing system does not outweigh.
 */
function sameDeal(a: Read, b: Read): boolean {
  if (a.kind !== b.kind || !a.sum || !b.sum || !a.sum.currency) return false;
  if (a.sum.currency !== b.sum.currency) return false;
  const [lo, hi] = [a.sum.amount, b.sum.amount].sort((x, y) => x - y) as [number, number];
  if (hi - lo > hi * SAME_SUM) return false;
  const both = (of: "suppliers" | "buyers" | "systems") => a[of].length > 0 && b[of].length > 0;
  const supplier = both("suppliers") && meet(a.suppliers, b.suppliers);
  if (both("suppliers") && !supplier) {
    const clash = both("systems") && !sameSystem(a.systems, b.systems);
    return !clash && (namesSupplier(a, b) || namesSupplier(b, a));
  }
  // One supplier's buyer is written many ways ("Bundeswehr", "German Armed Forces"), so a buyer that
  // reads differently is no evidence against; a different system is.
  const buyer = both("buyers") && meet(a.buyers, b.buyers);
  const system = both("systems") ? (sameSystem(a.systems, b.systems) ? 1 : -1) : 0;
  return Number(supplier) + Number(buyer) + system > 0;
}

/**
 * Two suppliers are one deal's when one record's own words name the other's: a report that has
 * Patria deliver "with BAE Systems as prime contractor" tells of BAE's contract.
 */
const namesSupplier = (a: Read, b: Read) =>
  companyNames(b.row.company).some((name) => mentions(a.row.customer ?? "", name));

interface Read {
  row: Procurement;
  kind: DealKind;
  sum: ReturnType<typeof dealAmount>;
  suppliers: string[];
  buyers: string[];
  systems: string[];
}

const read = (row: Procurement): Read => ({
  row,
  kind: dealKind(row),
  sum: dealAmount(row),
  suppliers: suppliers(row),
  buyers: dealBuyers(row).map((b) => b.key),
  systems: systems(row),
});

const said = (p: Procurement) =>
  (isUnknown(p.company) ? 0 : 4) + (dealBuyers(p).length ? 3 : 0) + (p.program ? 1 : 0);

/** The records of one deal, and the one that says most. */
export interface DealGroup extends Pick<Deal, "contract" | "records" | "kind"> {
  /** Every stored record of it, also a report read twice that `records` has once. */
  ids: string[];
}

/**
 * The records as deals. A report read twice is one (same-deal.ts), and so is one deal that several
 * outlets reported: added up by record, the $22.9 billion Tomahawk contract would count once for
 * every outlet that wrote about it. A weight that was read as a price is none. Order follows the
 * input.
 */
export const dealGroups = (records: readonly Procurement[]): DealGroup[] =>
  finish(dealGroupSteps(records));

/** `dealGroups`, which can be left after each record it has read. */
export function* dealGroupSteps(records: readonly Procurement[]): Generator<void, DealGroup[]> {
  const groups: Read[][] = [];
  const idsOf = new Map<Procurement, string[]>();
  for (const { contract, ids } of yield* sameDealSteps(records.filter((p) => !isWeight(p)))) {
    yield;
    idsOf.set(contract, ids);
    const r = read(contract);
    const group = groups.find((g) => sameDeal(g[0]!, r));
    if (group) group.push(r);
    else groups.push([r]);
  }
  return groups.map((group) => {
    const rows = group.map((r) => r.row);
    return {
      contract: rows.reduce((a, b) => (said(b) > said(a) ? b : a)),
      records: rows,
      kind: group[0]!.kind,
      ids: rows.flatMap((p) => idsOf.get(p)!),
    };
  });
}

/** Each deal with what its quotes say about it. */
export function deals(records: readonly Procurement[]): Deal[] {
  return dealGroups(records).map(({ contract, records: rows, kind }) => {
    const only = <T>(of: (p: Procurement) => T | undefined): T | undefined => {
      const stated = [...new Set(rows.map(of).filter((v): v is T & {} => v !== undefined))];
      return stated.length === 1 ? stated[0] : undefined;
    };
    return {
      contract,
      records: rows,
      outlets: new Set(rows.map((p) => procurementSource(p).name)).size,
      kind,
      incomplete:
        kind === "contract" && (isUnknown(contract.company) || !dealBuyers(contract).length),
      stage:
        kind === "contract"
          ? [...rows].sort(byNewestContract).map(dealStage).find(Boolean)
          : undefined,
      quantity: kind === "contract" ? only(dealQuantity) : undefined,
      deliveryYear: kind === "contract" ? only(deliveryYear) : undefined,
      agreedAt: only((p) => agreedAt(p, p.announcedAt)),
    };
  });
}

export interface Total {
  currency: string;
  amount: number;
  /** Deals added up, and the largest of them. */
  deals: number;
  largest: number;
}

/**
 * Contracts with both parties that a report says are signed, added up within each currency, most
 * deals first. One whose quote says neither may still be a plan ("Brazil to buy 16 more Gripens").
 * Never across currencies: no rate is stored with a deal, and one of today's would misstate one of 2018.
 */
export function totals(all: readonly Deal[]): Total[] {
  const by = new Map<string, Total>();
  for (const d of all) {
    if (d.kind !== "contract" || d.incomplete || d.stage !== "signed") continue;
    const sum = dealAmount(d.contract);
    if (!sum?.currency) continue;
    const t = by.get(sum.currency) ?? { currency: sum.currency, amount: 0, deals: 0, largest: 0 };
    by.set(sum.currency, {
      ...t,
      amount: t.amount + sum.amount,
      deals: t.deals + 1,
      largest: Math.max(t.largest, sum.amount),
    });
  }
  return [...by.values()].sort((a, b) => b.deals - a.deals || b.amount - a.amount);
}
