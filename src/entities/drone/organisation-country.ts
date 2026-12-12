import { countryCode } from "@/entities/normalization/country";
import { type Drone, organizationKey } from "./types";

/**
 * Which country an organisation is in, read from the catalogue and never stored: a stated link
 * has none for 1,217 of 1,300 entries' links, and the catalogue already knows where the systems
 * an organisation makes come from. Pure; the Supply chain page shows the country with its basis
 * and the origin repair reads it as a second reason for an unknown origin (origin-audit.ts).
 *
 * In this order:
 * 1. A country a report stated on a link (`OrganizationLink.country`), when the stated ones agree.
 * 2. The origin the systems it manufactures share: at least `ORG_MIN_SYSTEMS` systems with a known
 *    origin, and at least `ORG_MIN_SHARE` of them on one country. Two countries that split the
 *    systems (a Turkish maker with a Ukrainian licence build) give none, never the larger half.
 *
 * A system is not evidence for its own manufacturer when the question is about that system
 * (`exclude`), and a system whose origin the system itself derived from its manufacturer is not
 * evidence at all (`derivedFromManufacturer`): that would be a chain, one reading counted twice.
 */

/** Systems with a known origin an organisation needs before its systems say where it is. */
export const ORG_MIN_SYSTEMS = 3;
/** The share of those systems that must agree. 0.8 keeps one odd system in five from deciding. */
export const ORG_MIN_SHARE = 0.8;
/** Systems the origin repair needs behind a manufacturer's country before it fills an entry. */
export const ORG_FILL_MIN_SYSTEMS = 3;

export interface OrganisationCountry {
  country: string;
  basis: "stated" | "systems";
  /** stated: links stating it. systems: the systems that agree. */
  agree: number;
  /** stated: links stating any country. systems: systems with a known origin. */
  of: number;
  /** systems basis: ids and names of the agreeing systems, for a marker and a ledger reason. */
  systems: Array<{ id: string; name: string }>;
}

const known = (c: string | undefined): c is string => !!c && c !== "??" && c !== "-";

/** Names that are a bucket of not-knowing or several companies in one string, never one maker. */
const NOT_ONE_ORG =
  /^(?:unknown|n\/a|na|none|various|multiple|-|\?\?|\?)$|unidentified|unspecified|not stated|\s(?:\/|&|and|\+)\s|,/i;
/** "Inc.", "Ltd" after a comma is a legal form, not a second company. */
const LEGAL_FORM = /,\s*(?:inc|ltd|llc|gmbh|corp|co|ag|sa|plc|ab|as|oy|bv)\b\.?/gi;

export function usableOrganisationName(name: string | undefined): boolean {
  const n = (name ?? "").replace(LEGAL_FORM, "").trim();
  return !!n && !NOT_ONE_ORG.test(n) && !!organizationKey(n);
}

/** The origin a system's own reports or an analyst gave it, and not one derived from its maker. */
export function derivedFromManufacturer(d: Drone): boolean {
  const a = d.originAuto;
  return !!a && !a.revokedAt && !!a.basis && countryCode(a.origin) === countryCode(d.origin);
}

interface SystemFact {
  id: string;
  name: string;
  country: string;
  derived: boolean;
}

export interface OrganisationIndex {
  /** The country for an organisation key, or undefined. */
  country(
    key: string,
    opts?: {
      /** A system left out of the evidence: the one being judged. */
      exclude?: string;
      /** Skip the stated-link reading: the repair rests on systems only. */
      systemsOnly?: boolean;
    },
  ): OrganisationCountry | undefined;
  keys(): string[];
}

export function organisationIndex(drones: readonly Drone[]): OrganisationIndex {
  const stated = new Map<string, string[]>();
  const facts = new Map<string, SystemFact[]>();
  const noteSystem = (key: string, d: Drone) => {
    const code = d.origin ? countryCode(d.origin) : "";
    if (!known(code)) return;
    const list = facts.get(key) ?? [];
    if (!list.some((f) => f.id === d.id))
      list.push({ id: d.id, name: d.name, country: code, derived: derivedFromManufacturer(d) });
    facts.set(key, list);
  };
  for (const d of drones) {
    if (d.mergedInto) continue;
    if (usableOrganisationName(d.manufacturer)) noteSystem(organizationKey(d.manufacturer!), d);
    for (const l of d.organizationLinks ?? []) {
      const key = l.organizationId || organizationKey(l.name);
      if (!key) continue;
      const code = l.country ? countryCode(l.country) : "";
      if (known(code) && /^[A-Z]{2}$/.test(code))
        stated.set(key, [...(stated.get(key) ?? []), code]);
      if (l.role === "manufacturer" && usableOrganisationName(l.name)) noteSystem(key, d);
    }
  }

  const tally = (values: string[]) => {
    const by = new Map<string, number>();
    for (const v of values) by.set(v, (by.get(v) ?? 0) + 1);
    return [...by].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };

  const country: OrganisationIndex["country"] = (key, opts = {}) => {
    if (!opts.systemsOnly) {
      const s = stated.get(key) ?? [];
      const top = tally(s)[0];
      if (top && top[1] / s.length >= ORG_MIN_SHARE)
        return { country: top[0], basis: "stated", agree: top[1], of: s.length, systems: [] };
    }
    const own = (facts.get(key) ?? []).filter((f) => f.id !== opts.exclude && !f.derived);
    if (own.length < ORG_MIN_SYSTEMS) return undefined;
    const top = tally(own.map((f) => f.country))[0]!;
    if (top[1] < ORG_MIN_SYSTEMS || top[1] / own.length < ORG_MIN_SHARE) return undefined;
    return {
      country: top[0],
      basis: "systems",
      agree: top[1],
      of: own.length,
      systems: own.filter((f) => f.country === top[0]).map(({ id, name }) => ({ id, name })),
    };
  };
  return { country, keys: () => [...new Set([...stated.keys(), ...facts.keys()])] };
}

/** A sentence for the basis, for the page: "stated by 2 reports" or "from 27 of 30 systems". */
export function organisationBasis(c: OrganisationCountry): string {
  return c.basis === "stated"
    ? `stated in ${c.agree} of ${c.of} report${c.of === 1 ? "" : "s"}`
    : `from ${c.agree} of ${c.of} systems`;
}
