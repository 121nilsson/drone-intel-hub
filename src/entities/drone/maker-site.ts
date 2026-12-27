import { countryCode } from "@/entities/normalization/country";
import { blockedHost, publicHost } from "@/entities/source/discovery";
import { plainWords, UNPRODUCTIVE_REST_MS, type GapTarget } from "./collection-gaps";
import { derivedFromManufacturer, usableOrganisationName } from "./organisation-country";
import { organizationKey, type Drone } from "./types";

/**
 * The address of a system's maker, so the first search for its figure can be on the maker's own
 * site. Wikidata holds it (P856, "official website"). Pure; the lookup is in
 * shared/infra/sources/maker-sites.server.ts.
 *
 * The address steers a search and vouches for nothing: anyone can edit Wikidata, and only 6 of 97
 * addresses were also named with their maker in a report from an outlet we follow (2026-12-27; 30
 * were asked for). A figure from the page is unconfirmed as from any site we do not follow
 * (search-only.ts).
 */

/** One Wikidata item that carries a maker's name. */
export interface MakerItem {
  id: string;
  /** The label or alias that matched, as it was asked for. */
  name: string;
  sites: string[];
  /** Two-letter country codes. */
  countries: string[];
  /** Its English description and what it is an instance of. */
  about: string[];
}

export interface MakerQuestion {
  target: GapTarget;
  names: string[];
  /** The countries the maker's systems come from, by their own reports. */
  origins: string[];
}

export interface MakerSite {
  host: string;
  item: string;
}

const LEGAL_FORM =
  /[,\s]+(?:inc|ltd|llc|gmbh|corp|corporation|co|company|ag|sa|plc|ab|as|oy|bv|limited)\.?$/i;

/** The forms a maker's name is looked up under: "Israel Aerospace Industries (IAI)" is three. */
export function makerNames(maker: string): string[] {
  const plain = maker
    .slice(0, 120)
    .replace(/[«»"“”]/g, "")
    .trim();
  const inBrackets = [...plain.matchAll(/\(([^()]{3,60})\)/g)].map((m) => m[1]!);
  const without = plain
    .replace(/\([^()]{0,60}\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return [
    ...new Set(
      [plain, without, without.replace(LEGAL_FORM, ""), ...inBrackets].map((n) => n.trim()),
    ),
  ].filter((n) => n.length > 1);
}

/** What the item must be about: "Kongsberg" is also a town, and "Forterra" also makes bricks. */
const MAKES_SUCH_THINGS =
  /defen[cs]e|aerospace|aircraft|aviation|military|weapon|\barms\b|missile|munition|rocket|unmanned|drone|uav|helicopter|aeroplane|radar|naval|shipbuild|marine|robot/i;

/** Hosts one state shares among all its bodies: the site of a ministry, not of a maker. */
const SHARED_BY_A_STATE = /(?:^|\.)(?:gov|gouv|gob|mil|army|edu|ac|europa)(?:\.|$)/;

/** "co.uk", "com.ua": where a country registers its companies, and no company's own. */
const REGISTRY = /^(?:co|com|net|org)\.[a-z]{2}$/;

const siteHost = (url: string): string | undefined => {
  let host: string;
  try {
    const at = new URL(url);
    if (!/^https?:$/.test(at.protocol)) return undefined;
    // The root's own dot ("facebook.com.") would pass by every list of hosts.
    host = at.hostname
      .toLowerCase()
      .replace(/\.$/, "")
      .replace(/^www\./, "");
  } catch {
    return undefined;
  }
  if (REGISTRY.test(host)) return undefined;
  return publicHost(host) && !blockedHost(host) && !SHARED_BY_A_STATE.test(host) ? host : undefined;
};

/** The origin the system's own reports or an analyst gave it, as a two-letter code. */
const ownOrigin = (d: Drone): string | undefined => {
  const code = d.origin && !derivedFromManufacturer(d) ? countryCode(d.origin) : "";
  return /^[A-Z]{2}$/.test(code) ? code : undefined;
};

/**
 * The missing-figure targets to look up a maker for: the entry has a usable maker whose systems say
 * where it is, and its maker's site was not searched for it in the last 60 days.
 */
export function makerQuestions(
  targets: readonly GapTarget[],
  view: readonly Drone[],
  memory: ReadonlyMap<string, { lastAt: number; barren: number }>,
  now: number,
): MakerQuestion[] {
  const origins = new Map<string, Set<string>>();
  for (const d of view) {
    const origin = ownOrigin(d);
    if (!origin || !usableOrganisationName(d.manufacturer)) continue;
    const key = organizationKey(d.manufacturer!);
    origins.set(key, (origins.get(key) ?? new Set()).add(origin));
  }
  const byId = new Map(view.map((d) => [d.id, d]));
  return targets.flatMap((target) => {
    const d = target.kind === "missing_figure" && target.droneId && byId.get(target.droneId);
    if (!d || !usableOrganisationName(d.manufacturer)) return [];
    const last = memory.get(siteKey(d.id));
    if (last && now - last.lastAt < UNPRODUCTIVE_REST_MS) return [];
    // An entry with an origin of its own only where the maker is: our "Poseidon" is the Russian
    // torpedo with Boeing as maker, and Boeing's page is about the P-8 aircraft.
    const own = ownOrigin(d);
    const from = own ? [own] : [...(origins.get(organizationKey(d.manufacturer!)) ?? [])];
    return from.length ? [{ target, names: makerNames(d.manufacturer!), origins: from }] : [];
  });
}

const siteKey = (droneId: string) => `site:${droneId}`;

/**
 * The maker's site among the items that carry its name: those in a country its systems come from and
 * about such things. Undefined unless exactly one address is left. `refused` turns away hosts of many
 * authors the caller knows of.
 */
export function makerSite(
  q: Pick<MakerQuestion, "names" | "origins">,
  items: readonly MakerItem[],
  refused: (host: string) => boolean = () => false,
): MakerSite | undefined {
  const names = new Set(q.names);
  const found = items
    .filter(
      (i) =>
        names.has(i.name) &&
        i.countries.some((c) => q.origins.includes(c)) &&
        i.about.some((a) => MAKES_SUCH_THINGS.test(a)),
    )
    .flatMap((i) =>
      i.sites.flatMap((s) => {
        const host = siteHost(s);
        return host && !refused(host) ? [{ host, item: i.id }] : [];
      }),
    )
    .sort((a, b) => a.host.length - b.host.length || a.host.localeCompare(b.host));
  const first = found[0];
  // A subdomain is the same address: "defence.example.com" beside "example.com".
  return first && found.every((f) => onSite(f.host, first.host)) ? first : undefined;
}

export const onSite = (host: string, site: string) => host === site || host.endsWith(`.${site}`);

/**
 * The same target asked for on its maker's own site. Its key is its own, so the ordinary search for
 * the figure is still due and comes with the next run that has a slot for the entry.
 */
export function onMakerSite(target: GapTarget, site: MakerSite): GapTarget {
  return {
    ...target,
    // The one operator that leaves the server, with a host that `publicHost` has read.
    query: `site:${site.host} ${plainWords(target.name, 6)}`,
    key: siteKey(target.droneId!),
    site: site.host,
    siteItem: site.item,
    reason: `${target.reason}, first on its maker's own site ${site.host} (Wikidata ${site.item})`,
  };
}
