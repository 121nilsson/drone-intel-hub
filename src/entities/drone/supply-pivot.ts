import { countryCode } from "@/entities/normalization/country";
import { catalogueView } from "./identity-group";
import {
  organisationIndex,
  type OrganisationCountry,
  type OrganisationIndex,
} from "./organisation-country";
import { catalogNames } from "./catalog-names";
import { phoneticKey } from "./name-key";
import { isNamedPart } from "./named-part";
import { spellingGroups } from "./spelling-groups";
import { type Drone, type OrganizationRole, organizationKey } from "./types";

/**
 * The reverse of the dossier's supply panel: which systems use a component, which maker's parts
 * they carry, and which organisations stand behind them. Read over the catalogue readers see, so a
 * merged donor is not a second system. Folding is conservative (case, whitespace, punctuation):
 * names are never joined by similarity, because a wrong join here is an identity error. A page may
 * ask for spellings of one name in two alphabets as one row (spelling-groups.ts).
 */

export type PivotKind = "component" | "maker" | "organisation";

export interface PivotSystem {
  id: string;
  name: string;
  /** The system's own origin country (not the component's). */
  origin: string;
  /** Organisations only: the roles this organisation has for this system. */
  roles?: OrganizationRole[];
  /** Which side of the war operates it: RU, UA, both, or neither (never "none" for a stated one). */
  side: WarSide;
}

/**
 * The two sides the model knows: `Drone.operators` holds the battlefield operator's country, and
 * nothing in the catalogue defines belligerents or alignment beyond these two codes (a search of
 * entities and features found none), so a side is exactly RU or UA. Other operators are no side.
 */
export const WAR_SIDES = ["RU", "UA"] as const;
export type WarSide = "RU" | "UA" | "both" | "neither";

/** A system's side from its operators: operated by both counts for neither side alone. */
export function warSide(operators: readonly string[] | undefined): WarSide {
  const codes = new Set((operators ?? []).map((o) => countryCode(o)));
  const ru = codes.has("RU");
  const ua = codes.has("UA");
  return ru && ua ? "both" : ru ? "RU" : ua ? "UA" : "neither";
}

export interface PivotRow {
  kind: PivotKind;
  /** The folded key; the same text a link carries in the URL. */
  key: string;
  /** The name as most often written. */
  label: string;
  /** Other spellings joined into this row, with the key each had alone. */
  spellings: { key: string; label: string }[];
  /** Components only: at least one report names the part, or who makes it (named-part.ts). */
  named?: boolean;
  /** Components only: the part's category and the manufacturer(s) naming it. */
  category?: string;
  makers: string[];
  /** Makers only: the parts of theirs the systems carry. */
  parts: string[];
  systems: PivotSystem[];
  /** Countries the component/maker is stated to come from (not the systems'). */
  originCountries: string[];
  /** Distinct reports backing it, or null when nothing it was read from carries a source. */
  reportCount: number | null;
  /** Organisations: the union of roles over its systems. */
  roles: OrganizationRole[];
  /**
   * Used by both sides of the war: at least one system only Russia's side operates and at least
   * one only Ukraine's side operates. A system both operate counts for neither.
   */
  sharedAcrossSides: boolean;
  /** Systems of two or more known origin countries, said quietly: it is not a sides finding. */
  mixedOrigins: string[];
  /** Organisations: where it is, with what that rests on (organisation-country.ts). */
  country?: OrganisationCountry;
  /** The schema's "Unknown" maker: a bucket of not-knowing, never a shared maker. */
  unknown: boolean;
}

export interface SupplyPivot {
  components: PivotRow[];
  makers: PivotRow[];
  organisations: PivotRow[];
}

const UNKNOWN_KEY = "unknown";
const noOrigin = (c: string | undefined) => !c || c === "??" || c === "-";

/** Lower-case, trimmed, punctuation and runs of space collapsed to one space. */
export function foldSupplyName(s: string | undefined): string {
  return (s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Part and model together: a different model of the same part is a different row. */
export function componentKey(c: { part: string; model?: string | undefined }): string {
  const part = foldSupplyName(c.part);
  const model = foldSupplyName(c.model);
  return model ? `${part} | ${model}` : part;
}

export function makerKey(name: string | undefined): string {
  return foldSupplyName(name) || UNKNOWN_KEY;
}

interface Acc {
  kind: PivotKind;
  key: string;
  labels: Map<string, number>;
  category?: string;
  makers: Set<string>;
  parts: Set<string>;
  systems: Map<string, PivotSystem>;
  countries: Set<string>;
  evidence: Set<string>;
  roles: Set<OrganizationRole>;
  spellings: { key: string; label: string }[];
  named: boolean;
}

function touch(
  map: Map<string, Acc>,
  kind: PivotKind,
  key: string,
  label: string,
  sys: Drone,
): Acc {
  let a = map.get(key);
  if (!a) {
    a = {
      kind,
      key,
      labels: new Map(),
      makers: new Set(),
      parts: new Set(),
      systems: new Map(),
      countries: new Set(),
      evidence: new Set(),
      roles: new Set(),
      spellings: [],
      named: false,
    };
    map.set(key, a);
  }
  const l = label.trim();
  if (l) a.labels.set(l, (a.labels.get(l) ?? 0) + 1);
  if (!a.systems.has(sys.id))
    a.systems.set(sys.id, {
      id: sys.id,
      name: sys.name,
      origin: sys.origin,
      side: warSide(sys.operators),
    });
  return a;
}

const mostWritten = (a: Acc): string =>
  [...a.labels].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0]?.[0] ?? a.key;

/** One entry per name: spellings of the same name go into the one on most systems. */
function joinSpellings(map: Map<string, Acc>): Map<string, Acc> {
  const ordered = [...map.values()].sort(
    (x, y) => y.systems.size - x.systems.size || x.key.localeCompare(y.key),
  );
  const leader = spellingGroups(
    ordered
      .filter((a) => a.key !== UNKNOWN_KEY)
      .map((a) => ({ key: a.key, label: mostWritten(a), systems: new Set(a.systems.keys()) })),
  );
  for (const from of ordered) {
    const into = map.get(leader.get(from.key) ?? from.key)!;
    if (into === from) continue;
    into.spellings.push({ key: from.key, label: mostWritten(from) });
    for (const [id, s] of from.systems) {
      const has = into.systems.get(id);
      if (!has) into.systems.set(id, s);
      else if (s.roles) has.roles = [...new Set([...(has.roles ?? []), ...s.roles])].sort();
    }
    for (const field of ["makers", "parts", "countries", "evidence"] as const)
      for (const v of from[field]) into[field].add(v);
    for (const r of from.roles) into.roles.add(r);
    map.delete(from.key);
  }
  return map;
}

/** Where an organisation is, asked for each of its spellings; none when they disagree. */
function countryOf(a: Acc, orgs: OrganisationIndex): OrganisationCountry | undefined {
  const found = [a.key, ...a.spellings.map((s) => s.key)].flatMap((k) => orgs.country(k) ?? []);
  return found.every((c) => c.country === found[0]!.country) ? found[0] : undefined;
}

function finish(a: Acc, orgs: OrganisationIndex): PivotRow {
  const systems = [...a.systems.values()].sort((x, y) => x.name.localeCompare(y.name));
  const origins = [...new Set(systems.map((s) => s.origin).filter((o) => !noOrigin(o)))].sort();
  const bothSides = systems.some((s) => s.side === "RU") && systems.some((s) => s.side === "UA");
  const country = a.kind === "organisation" ? countryOf(a, orgs) : undefined;
  const unknown = a.key === UNKNOWN_KEY && a.kind !== "component";
  return {
    kind: a.kind,
    key: a.key,
    label: mostWritten(a),
    spellings: a.spellings,
    ...(a.kind === "component" ? { named: a.named } : {}),
    ...(a.category ? { category: a.category } : {}),
    makers: [...a.makers].sort(),
    parts: [...a.parts].sort(),
    systems,
    originCountries: [...a.countries].filter((c) => !noOrigin(c)).sort(),
    reportCount: a.evidence.size ? a.evidence.size : null,
    roles: [...a.roles].sort(),
    sharedAcrossSides: !unknown && bothSides,
    mixedOrigins: !unknown && origins.length >= 2 ? origins : [],
    ...(country ? { country } : {}),
    unknown,
  };
}

/** Most systems first, then name; the unknown-maker bucket always last. */
const order = (x: PivotRow, y: PivotRow) =>
  Number(x.unknown) - Number(y.unknown) ||
  y.systems.length - x.systems.length ||
  x.label.localeCompare(y.label);

/** What a report is, for counting: its source id, else its evidence text, else nothing. */
const evidenceOf = (sourceId?: string, evidence?: string): string | undefined => {
  const s = sourceId?.trim();
  if (s) return `src:${s}`;
  const e = foldSupplyName(evidence);
  return e ? `txt:${e}` : undefined;
};

export function supplyPivot(
  raw: readonly Drone[],
  opts: { joinSpellings?: boolean } = {},
): SupplyPivot {
  const drones = catalogueView(raw);
  const systemKeys = new Set(drones.flatMap((d) => catalogNames(d).map(phoneticKey)));
  const components = new Map<string, Acc>();
  const makers = new Map<string, Acc>();
  const orgs = new Map<string, Acc>();

  for (const d of drones) {
    for (const c of d.components ?? []) {
      const key = componentKey(c);
      if (key) {
        const a = touch(
          components,
          "component",
          key,
          c.model ? `${c.part} (${c.model})` : c.part,
          d,
        );
        if (isNamedPart(c, systemKeys)) a.named = true;
        if (c.category && !a.category) a.category = c.category;
        if (c.manufacturer) a.makers.add(c.manufacturer.trim());
        if (c.origin) a.countries.add(c.origin.trim().toUpperCase());
        const ev = evidenceOf(c.sourceId, c.evidence);
        if (ev) a.evidence.add(ev);
      }
      const mk = makerKey(c.manufacturer);
      const m = touch(makers, "maker", mk, c.manufacturer || "Unknown", d);
      if (c.origin) m.countries.add(c.origin.trim().toUpperCase());
      if (key) m.parts.add(c.model ? `${c.part} (${c.model})` : c.part);
      const ev = evidenceOf(c.sourceId, c.evidence);
      if (ev) m.evidence.add(ev);
    }

    // Organisations: the system's own manufacturer plus every link; roles are kept per system.
    const add = (
      name: string,
      id: string | undefined,
      role: OrganizationRole,
      country?: string,
      src?: string,
      evidence?: string,
    ) => {
      const key = id || organizationKey(name);
      const a = touch(orgs, "organisation", key, name, d);
      const s = a.systems.get(d.id)!;
      s.roles = [...new Set([...(s.roles ?? []), role])].sort();
      a.roles.add(role);
      if (country) a.countries.add(country.trim().toUpperCase());
      const ev = evidenceOf(src, evidence);
      if (ev) a.evidence.add(ev);
    };
    if (d.manufacturer?.trim()) add(d.manufacturer, undefined, "manufacturer");
    for (const l of d.organizationLinks ?? []) {
      if (l.name.trim()) add(l.name, l.organizationId, l.role, l.country, l.source, l.evidence);
    }
  }

  const index = organisationIndex(drones);
  const out = (m: Map<string, Acc>) => [...m.values()].map((a) => finish(a, index)).sort(order);
  const joined = (m: Map<string, Acc>) => out(opts.joinSpellings ? joinSpellings(m) : m);
  return { components: out(components), makers: joined(makers), organisations: joined(orgs) };
}

/** Other systems carrying a row, for the dossier's "also used by N other systems". */
export function otherSystems(row: PivotRow | undefined, droneId: string): number {
  return row ? row.systems.filter((s) => s.id !== droneId).length : 0;
}
