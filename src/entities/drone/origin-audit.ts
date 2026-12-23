import { countryCode } from "@/entities/normalization/country";
import { outletKey } from "@/entities/source/outlet-record";
import { sourceCount, type SupportPost } from "./alias-support";
import {
  ORG_FILL_MIN_SYSTEMS,
  usableOrganisationName,
  type OrganisationIndex,
} from "./organisation-country";
import { carriedHistory, reapplyCheck, withdrawal } from "./reapply";
import { SEED_DRONES } from "./seed";
import {
  organizationKey,
  type Drone,
  type Extraction,
  type OriginAuto,
  type OriginClaim,
  type OriginReview,
} from "./types";
import type { IndependenceContext } from "./verification-sources";

/**
 * A system's country of origin is set once, when an entry is created, and nothing after that
 * read it again: PAC-2 came out of a 31-system news digest as Russian, and six later reports
 * saying American changed nothing. Each report's reading is kept on the entry (`originClaims`),
 * and this module says what the readings support. Pure: it proposes, the catalogue applies.
 *
 * - An unknown origin ("??") is filled when at least two independent sources agree and no report
 *   disagrees: there is nothing to overrule and the reports are of one mind. The repair does that
 *   unattended. Sources are counted as every identity gate counts them (`originTally`): one
 *   outlet, one text, one relayed origin or one echo network is one source, and an outlet on
 *   probation or known only through gap-collected posts is not a witness.
 * - A stored origin no report gives, where every report gives one other country, is changed the
 *   same way: the stored value rests on nothing on record. An analyst's origin is never changed,
 *   and neither is one the entry was imported with (`importedWithOrigin`): reports that give
 *   another country are then often about a namesake (Anduril's Altius filed under Sokol's).
 * - A stored origin that nothing on record gives - no report, no import, no maker, no analyst - and
 *   that a report contradicts is withheld: the origin is unknown until two sources agree.
 * - An unknown origin no report gives a country for is read from the system's manufacturer when
 *   that organisation's other systems, at least three whose origin a report or an analyst gave,
 *   share one country (`manufacturerOrigin`). It is marked with its basis, is replaced by a
 *   report-based fill as soon as two reports agree, and is withdrawn when the basis stops holding.
 * - When the reports disagree, a clear majority decides (`majorityOrigin`): at least five independent
 *   sources give one country, and at least five for each one that gives any other. It fills an
 *   unknown origin and changes a stored one, with the dissent kept on the marker (`against`), and the
 *   nightly check withdraws it once it falls under three to one. Geran-4 stood as Ukrainian with 18
 *   sources saying Russia and two saying Ukraine. The entries merged into this one count with it.
 *   Never against an analyst, an import, or the country the maker's other systems share: many
 *   reports are then often about a namesake.
 * - A smaller majority is only proposed, and shown as disputed when both countries have support:
 *   Geran-2 is an Iranian design built in Russia, and its sources split 14 to 11. A country the
 *   analyst turned down is never proposed again.
 */

/** No origin yet: how promotion writes an entry whose report named none. */
export const UNKNOWN_ORIGIN = "??";

const known = (code: string | undefined) => !!code && code !== UNKNOWN_ORIGIN && code !== "-";

const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The origin an extraction gives for one system. The per-system extraction when the report has
 * them: the top-level origin belongs to whichever system the model called primary, and in a
 * digest of thirty systems it is often another system's country - PAC-2's "RU" was.
 */
export function originFor(
  e: Pick<Extraction, "origin" | "name" | "systemExtractions">,
  system: { id?: string; name: string; aliases?: readonly string[] },
): string | undefined {
  const names = new Set([system.name, ...(system.aliases ?? [])].map(fold));
  const own = (e.systemExtractions ?? []).find(
    (x) => (system.id && x.matchId === system.id) || names.has(fold(x.name)),
  );
  if (e.systemExtractions?.length) {
    const code = own?.origin ? countryCode(own.origin) : undefined;
    return known(code) ? code : undefined;
  }
  if (!e.name || !names.has(fold(e.name))) return undefined;
  const code = e.origin ? countryCode(e.origin) : undefined;
  return known(code) ? code : undefined;
}

/** The entry with one more report's reading; a candidate already counted adds nothing. */
export function withOriginClaim(drone: Drone, claim: OriginClaim): Drone {
  const claims = drone.originClaims ?? [];
  if (claim.candidateId && claims.some((c) => c.candidateId === claim.candidateId)) return drone;
  return { ...drone, originClaims: [...claims, claim] };
}

export interface OriginProposal {
  /** fill: the origin is unknown and the reports agree; change: the reports contradict it. */
  kind: "fill" | "change";
  country: string;
  /** Independent sources giving that country, and those giving any. */
  support: number;
  total: number;
  /** Every country the reports gave, most first. */
  tally: OriginTally[];
  /** A change the repair applies on its own: every report gives this country, or a clear majority. */
  auto?: boolean;
  /** Independent sources giving another country, when a clear majority overrules them. */
  against?: number;
}

/** At least this many independent sources must give a country before it is proposed. */
export const ORIGIN_MIN_SUPPORT = 2;

/**
 * What lets the reports decide although some disagree: this many independent sources for a country,
 * and this many for each one against it. On 2026-12-23 three entries met it with a stored origin
 * that was unknown or another one (Geran-4 18 to 3, Bars 13 to 1, FP-5 10 to 2), and none of the
 * split ones did (NASAMS 8 to 7, MQ-28 6 to 5, Hornet 5 to 4).
 */
export const ORIGIN_MAJORITY = 5;

/** The majority it keeps: under it the change is withdrawn. Lower, so one report does not flip it. */
export const ORIGIN_MAJORITY_HOLDS = 3;

/**
 * What the counting may know beyond the claims: the run's independence context, and the post
 * behind a claim where the caller has the archive (its text hash, photos and attribution). With
 * neither, an outlet is what counts, which is what a page can know.
 */
export interface OriginEvidence {
  ctx?: IndependenceContext | undefined;
  post?: ((sourceId: string) => SupportPost | undefined) | undefined;
  /** The makers' countries: a majority never overrules the one the maker's other systems share. */
  orgs?: OrganisationIndex | undefined;
  /** The entries merged into this one: their reports, imports and rulings count with its own. */
  group?: readonly Drone[] | undefined;
}

export interface OriginTally {
  country: string;
  /** Independent sources that can be a witness for it: what a fill needs two of. */
  count: number;
  /** Reports that give it, however many sources they are: any one is enough to disagree. */
  reports: number;
}

/**
 * The countries the reports give the entry, most independent sources first. A country stays in
 * the tally with a count of 0 when only sources that cannot be a witness give it, so it still
 * stands against a fill. As a "blocker" every source counts, one that cannot be a witness too: what
 * stands against a majority is counted so. The reports of the entries merged into it (`group`)
 * count with its own: two rules that counted different reports would undo each other.
 */
export function originTally(
  drone: Drone,
  evidence: OriginEvidence = {},
  role: "witness" | "blocker" = "witness",
): OriginTally[] {
  const by = new Map<string, SupportPost[]>();
  for (const c of groupClaims([drone, ...(evidence.group ?? [])])) {
    const code = countryCode(c.country);
    if (!known(code)) continue;
    const post = (c.sourceId ? evidence.post?.(c.sourceId) : undefined) ?? {
      id: c.sourceId ?? c.candidateId ?? c.source,
      // By the outlet's key, so two feeds of one outlet ("X (War)", "X (Economy)") are one.
      outlet: outletKey(c.source) || c.source.split(" · ")[0]!,
      text: "",
    };
    by.set(code, [...(by.get(code) ?? []), post]);
  }
  return [...by.entries()]
    .map(([country, posts]) => ({
      country,
      count: sourceCount(posts, evidence.ctx, role),
      reports: posts.length,
    }))
    .sort(
      (a, b) => b.count - a.count || b.reports - a.reports || a.country.localeCompare(b.country),
    );
}

/** The country the maker's other systems, at least three, share. */
function makerCountry(drone: Drone, index: OrganisationIndex): string | undefined {
  if (!usableOrganisationName(drone.manufacturer)) return undefined;
  const maker = index.country(organizationKey(drone.manufacturer!), {
    exclude: drone.id,
    systemsOnly: true,
  });
  return maker && maker.agree >= ORG_FILL_MIN_SYSTEMS ? maker.country : undefined;
}

const SEED_IDS: ReadonlySet<string> = new Set(SEED_DRONES.map((d) => d.id));

/**
 * Whether the stored origin came with the entry itself: a seed entry, or one created from its
 * Wikidata or Wikipedia card. That card is a source of its own, and no report has to repeat it.
 */
export const importedWithOrigin = (drone: Drone): boolean =>
  SEED_IDS.has(drone.id) || (!!drone.reference && drone.reference.importedAt === drone.createdAt);

/**
 * Whether the stored origin is known, reports give the entry a country, and nothing on record
 * gives this one: no report, no analyst, not the entry's own import, not the country its maker's
 * other systems share. An entry with no origin reports is not judged. What the entries merged into
 * this one have on record (`group`) speaks for it too: readers see them as one.
 */
export function originUnsupported(
  drone: Drone,
  index: OrganisationIndex,
  group: readonly Drone[] = [],
): boolean {
  const code = drone.origin ? countryCode(drone.origin) : "";
  if (!known(code) || !drone.originClaims?.length) return false;
  if (drone.originReview?.origin && countryCode(drone.originReview.origin) === code) return false;
  const gives = (d: Drone) =>
    originTally(d).some((t) => t.country === code) ||
    (importedWithOrigin(d) && countryCode(d.origin) === code);
  if (gives(drone) || group.some(gives)) return false;
  return makerCountry(drone, index) !== code;
}

/**
 * An origin the entry was imported with that at least two independent sources contradict with one
 * voice, and none gives: the import may be wrong. The reports may as well be about a namesake, so
 * the system changes nothing and the analyst gets it as a proposal.
 */
export function importContradicted(drone: Drone): OriginProposal | undefined {
  const p = importedWithOrigin(drone) ? originProposal(drone) : undefined;
  return p?.kind === "change" && p.tally.length === 1 ? p : undefined;
}

/**
 * Whether the repair withholds the stored origin (`originUnsupported`). Only a value nobody
 * decided on: an analyst's ruling and a fill of the system's own have their own way back, and an
 * origin withheld before and restored is not withheld twice. Nor is one a withdrawn majority
 * restored: a new marker would drop what the withdrawal recorded, and the same reports would
 * change it again.
 */
export const withholdOrigin = (
  drone: Drone,
  index: OrganisationIndex,
  group: readonly Drone[] = [],
): boolean =>
  !drone.mergedInto &&
  !drone.originReview &&
  (!drone.originAuto ||
    (!!drone.originAuto.revokedAt &&
      !drone.originAuto.against &&
      known(drone.originAuto.origin))) &&
  originTally(drone).length > 0 &&
  originUnsupported(drone, index, group);

/** Whether the entry's origin is the one the system's own marker, still in force, gave it. */
const setBySystem = (d: Drone): boolean =>
  !!d.originAuto &&
  !d.originAuto.revokedAt &&
  countryCode(d.originAuto.origin) === countryCode(d.origin);

/**
 * Whether an analyst ruled, or the entry was imported, with a country other than this one. The
 * system never changes a country an import came with, so an import that carries its marker, in
 * force or withdrawn, came with none.
 */
const ruledOrImportedElse = (d: Drone, country: string): boolean =>
  d.originReview
    ? countryCode(d.originReview.origin) !== country
    : importedWithOrigin(d) &&
      !d.originAuto &&
      known(d.origin) &&
      countryCode(d.origin) !== country;

/** The country a clear majority gives, how many sources do, and how many give another one. */
export interface OriginMajority {
  country: string;
  support: number;
  against: number;
  total: number;
  tally: OriginTally[];
}

/**
 * The country the reports give although some disagree: at least `least` independent sources, and
 * that many for each one against. The two sides are counted differently on purpose: only a source
 * that can be a witness speaks for the country, and every source speaks against it. The reports
 * of the entries merged into this one count too, since readers see them as one. Undefined when
 * nobody disagrees (that is the plain fill), when an analyst gave the entry or one merged into it
 * another country, when one of them was imported with another, and when the maker's other systems
 * share another.
 */
export function majorityOrigin(
  drone: Drone,
  evidence: OriginEvidence = {},
  least: number = ORIGIN_MAJORITY,
): OriginMajority | undefined {
  if (drone.mergedInto) return undefined;
  const tally = originTally(drone, evidence);
  const top = tally[0];
  if (!top || tally.length < 2 || top.count < least) return undefined;
  const against = originTally(drone, evidence, "blocker")
    .filter((t) => t.country !== top.country)
    .reduce((n, t) => n + Math.max(1, t.count), 0);
  if (top.count < least * against) return undefined;
  if ([drone, ...(evidence.group ?? [])].some((d) => ruledOrImportedElse(d, top.country)))
    return undefined;
  const maker = evidence.orgs && makerCountry(drone, evidence.orgs);
  if (maker && maker !== top.country) return undefined;
  return { country: top.country, support: top.count, against, total: top.count + against, tally };
}

/** The origin reports of an entry and the ones merged into it, each candidate once. */
export function groupClaims(members: readonly Drone[]): OriginClaim[] {
  const seen = new Set<string>();
  return members
    .flatMap((d) => d.originClaims ?? [])
    .filter((c) => !c.candidateId || (!seen.has(c.candidateId) && !!seen.add(c.candidateId)));
}

/** What the reports support about the entry's origin, or undefined when nothing is to be done. */
export function originProposal(
  drone: Drone,
  evidence: OriginEvidence = {},
): OriginProposal | undefined {
  const stored = known(drone.origin) ? countryCode(drone.origin) : undefined;
  // A country with a report of its own gives way only to a clear majority; short of that it is a
  // dispute (`originStanding`) until the analyst decides.
  const decided = majorityOrigin(drone, evidence);
  if (decided)
    return decided.country === stored
      ? undefined
      : { kind: stored ? "change" : "fill", ...decided, ...(stored ? { auto: true } : {}) };
  const tally = originTally(drone, evidence);
  const top = tally[0];
  if (!top || top.count < ORIGIN_MIN_SUPPORT) return undefined;
  const total = tally.reduce((n, t) => n + t.count, 0);
  const turnedDown = new Set(drone.originReview?.turnedDown ?? []);
  if (turnedDown.has(top.country)) return undefined;
  const mergedElse = (evidence.group ?? []).some((d) => ruledOrImportedElse(d, top.country));
  if (!stored)
    // Fill only when nothing disagrees; a split leaves the unknown for the analyst.
    return tally.length === 1 && !mergedElse
      ? { kind: "fill", country: top.country, support: top.count, total, tally }
      : undefined;
  if (top.country === stored) return undefined;
  // The analyst set this origin: reports outrank nothing an analyst decided.
  if (drone.originReview?.origin === stored) return undefined;
  // No report gives the stored country and every report gives one other: the stored value rests
  // on nothing on record (PAC-2's "RU" came from a digest's top-level origin), so the repair
  // changes it as it fills an unknown one.
  if (tally.length === 1 && !drone.originReview && !importedWithOrigin(drone) && !mergedElse)
    return { kind: "change", country: top.country, support: top.count, total, tally, auto: true };
  if (top.count * 2 <= total) return undefined;
  return { kind: "change", country: top.country, support: top.count, total, tally };
}

/**
 * How the entry's origin stands, for the page: the analyst's decision, the system's fill or
 * change, a dispute (two countries each with the support a fill needs), or the stored value as it was
 * written. An origin a clear majority decided stands as the system's, with the dissent beside it,
 * until the nightly check takes it back: that one counts with the archive, and a page cannot.
 */
export type OriginStanding =
  | { state: "analyst"; origin: string }
  | { state: "disputed"; countries: OriginTally[] }
  | {
      state: "auto";
      origin: string;
      reports: number;
      /** What `reports` counts: independent sources, or reports on a fill from before that. */
      counted: "sources" | "reports";
      previous: string;
      /** Independent sources that give another country, when a clear majority decided. */
      against?: number;
    }
  | { state: "stored"; origin: string };

export function originStanding(drone: Drone): OriginStanding {
  const origin = known(drone.origin) ? countryCode(drone.origin) : UNKNOWN_ORIGIN;
  if (drone.originReview?.origin) return { state: "analyst", origin };
  const auto = drone.originAuto;
  const supported = originTally(drone).filter((t) => t.count >= ORIGIN_MIN_SUPPORT);
  const decided = !!auto?.against && setBySystem(drone);
  if (supported.length >= 2 && !decided) return { state: "disputed", countries: supported };
  if (auto && !auto.revokedAt && countryCode(auto.origin) === origin)
    return {
      state: "auto",
      origin,
      reports: auto.reports,
      counted: auto.counted ?? "reports",
      previous: auto.previous,
      ...(auto.against ? { against: auto.against } : {}),
    };
  return { state: "stored", origin };
}

/**
 * The analyst's decision: the origin is `origin`, and every other country the reports proposed
 * is turned down, so the proposal does not come back with the next report.
 */
export function decideOrigin(drone: Drone, origin: string, at: string): Drone {
  // The analyst owns the value now: the system's fill marker goes, so a later withdrawal of the
  // fill can never restore `previous` over the analyst's decision.
  const { originAuto: _auto, ...rest } = drone;
  const code = countryCode(origin) || UNKNOWN_ORIGIN;
  const proposed = originTally(drone)
    .map((t) => t.country)
    .filter((c) => c !== code);
  const review: OriginReview = {
    origin: code,
    turnedDown: [...new Set([...(drone.originReview?.turnedDown ?? []), ...proposed])].filter(
      (c) => c !== code,
    ),
    at,
    by: "analyst",
  };
  return { ...rest, origin: code, originReview: review, updatedAt: at };
}

/**
 * Take back an origin the system filled: `previous` is restored and the marker keeps what the
 * fill rested on, with `revokedAt`, so the repair does not fill it again on the same evidence
 * (`originFillAllowed`). Undefined when there is nothing of the system's to take back: no marker,
 * already withdrawn, an analyst's decision stands, or the origin has been changed since.
 */
export function withdrawOriginFill(drone: Drone, reason: string, at: string): Drone | undefined {
  const auto = drone.originAuto;
  if (!auto || auto.revokedAt || drone.originReview?.origin) return undefined;
  if (countryCode(drone.origin) !== countryCode(auto.origin)) return undefined;
  return {
    ...drone,
    origin: auto.previous,
    originAuto: {
      ...auto,
      ...withdrawal(
        auto,
        auto.basis ? auto.basis.systems.length : fillStoodOn(auto),
        at,
        originTally(drone).find((t) => t.country === countryCode(auto.origin))?.count,
      ),
      revokedReason: reason.slice(0, 300),
    },
    updatedAt: at,
  };
}

/**
 * The independent sources a report-based fill rested on. A fill from before sources were counted
 * stored its reports: its outlets are the most they can have been.
 */
export function fillStoodOn(auto: OriginAuto): number {
  if (auto.counted === "sources") return auto.reports;
  const outlets = new Set(auto.sources.map((s) => outletKey(s) || s)).size;
  return outlets ? Math.min(auto.reports, outlets) : auto.reports;
}

/** What a manufacturer-based fill rests on: the maker and the other systems that share a country. */
export interface ManufacturerOrigin {
  country: string;
  manufacturer: string;
  systems: Array<{ id: string; name: string }>;
  /** Systems of the maker with a known origin, the agreeing ones among them. */
  of: number;
}

/**
 * The country the entry's manufacturer gives it, when nothing else can. Every condition: the origin
 * is unknown, no report gives it any country (the report-based fill has nothing), no analyst
 * decided it, it is not a merge donor, and the manufacturer is one organisation whose country rests
 * on at least `ORG_FILL_MIN_SYSTEMS` other systems with an origin of their own (this entry never counts for itself,
 * and a system whose origin was derived from a manufacturer is not evidence: no chains). A country
 * a report stated on the maker's links that is another country blocks it.
 */
export function manufacturerOrigin(
  drone: Drone,
  index: OrganisationIndex,
): ManufacturerOrigin | undefined {
  if (known(drone.origin) || drone.mergedInto || drone.originReview) return undefined;
  if (originTally(drone).length) return undefined;
  if (!usableOrganisationName(drone.manufacturer)) return undefined;
  const key = organizationKey(drone.manufacturer!);
  const c = index.country(key, { exclude: drone.id, systemsOnly: true });
  if (!c || c.agree < ORG_FILL_MIN_SYSTEMS) return undefined;
  const stated = index.country(key);
  if (stated?.basis === "stated" && stated.country !== c.country) return undefined;
  return {
    country: c.country,
    manufacturer: drone.manufacturer!.trim(),
    systems: c.systems,
    of: c.of,
  };
}

/** Whether a manufacturer-based fill still has its basis: false means it is to be withdrawn. */
export function manufacturerFillHolds(drone: Drone, index: OrganisationIndex): boolean {
  const auto = drone.originAuto;
  if (!auto?.basis || auto.revokedAt) return true;
  if (countryCode(auto.origin) !== countryCode(drone.origin)) return true;
  if (drone.originReview?.origin) return true;
  if (originTally(drone).some((t) => t.country !== countryCode(auto.origin))) return false;
  if (!usableOrganisationName(drone.manufacturer)) return false;
  const key = organizationKey(drone.manufacturer!);
  const c = index.country(key, { exclude: drone.id, systemsOnly: true });
  return !!c && c.country === countryCode(auto.origin) && c.agree >= ORG_FILL_MIN_SYSTEMS;
}

/**
 * Whether the repair may fill from the manufacturer again after a withdrawal: the reapply rule
 * (reapply.ts), counting systems as the evidence. A withdrawn report-based fill is not this reason's.
 */
export function manufacturerFillAllowed(
  drone: Drone,
  fill: ManufacturerOrigin,
  at: string = new Date().toISOString(),
): boolean {
  const auto = drone.originAuto;
  if (!auto?.revokedAt || !auto.basis) return true;
  if (countryCode(auto.origin) !== fill.country) return true;
  return reapplyCheck(auto, {
    evidence: fill.systems.length,
    stoodOn: auto.basis.systems.length,
    at: Date.parse(at),
  }).ok;
}

/**
 * Whether a country the repair filled from the reports still has the independent sources a fill
 * needs. False means it is to be withdrawn (the nightly invariants do it): a fill made when two
 * reports were counted, which turn out to be one source, rests on one. An entry with no origin
 * reports on record is not judged: there is nothing to count. Neither is a change of a stored
 * country no report gave: taking it back would restore it. One a clear majority decided is judged
 * by the majority it must keep (`ORIGIN_MAJORITY_HOLDS`), whatever it replaced.
 */
export function reportFillHolds(drone: Drone, evidence: OriginEvidence = {}): boolean {
  const auto = drone.originAuto;
  if (!auto || auto.basis || auto.revokedAt || drone.originReview?.origin) return true;
  const tally = originTally(drone, evidence);
  if (!tally.length || (known(auto.previous) && !auto.against)) return true;
  const code = countryCode(auto.origin);
  if (countryCode(drone.origin) !== code) return true;
  if (auto.against) {
    // An entry merged into another is not shown; the one it went into is judged with its reports.
    if (drone.mergedInto) return true;
    // With the dissent gone (a report re-read) it rests on what any other fill does, below.
    if (tally.length > 1)
      return majorityOrigin(drone, evidence, ORIGIN_MAJORITY_HOLDS)?.country === code;
  }
  const have = tally.find((t) => t.country === code)?.count ?? 0;
  return have >= ORIGIN_MIN_SUPPORT;
}

/** The ledger sentence for a fill: from reports, or from the maker's other systems. */
export function originFillReason(name: string, auto: NonNullable<Drone["originAuto"]>): string {
  if (auto.basis)
    return `${name}: unknown origin read as ${auto.origin} from its manufacturer ${auto.basis.manufacturer}; no report gives a country, ${auto.basis.systems.length} of its ${auto.basis.of} other systems share it (${auto.basis.systems
      .slice(0, 5)
      .map((x) => x.name)
      .join(", ")})`;
  if (!known(auto.origin))
    return `${name}: origin ${auto.previous} withheld; no report gives it, and neither does the entry's import or its maker, so the origin is unknown until two independent sources agree`;
  if (auto.against)
    return `${name}: ${known(auto.previous) ? `origin ${auto.previous} changed to` : "unknown origin filled with"} ${auto.origin}; ${auto.reports} independent source(s) give it against ${auto.against} that give another country`;
  return auto.previous && auto.previous !== UNKNOWN_ORIGIN
    ? `${name}: origin ${auto.previous} changed to ${auto.origin}; ${auto.reports} independent source(s) give it, no report gives ${auto.previous}`
    : `${name}: unknown origin filled with ${auto.origin}; ${auto.reports} independent source(s) agree, no report disagrees`;
}

/**
 * Whether the repair may fill `proposal` again. After a withdrawal the same country comes back
 * under the shared re-apply rule (reapply.ts): more reports than it ever rested on, and the
 * cool-down passed; an analyst's decision on the origin is final. A different country is a new fill.
 */
export function originFillAllowed(
  drone: Drone,
  proposal: OriginProposal,
  at: string = new Date().toISOString(),
): boolean {
  const auto = drone.originAuto;
  // A withdrawn manufacturer-based fill is another reason: a report gives it a fresh start.
  if (!auto?.revokedAt || auto.basis) return true;
  if (drone.originReview) return false;
  if (countryCode(auto.origin) !== proposal.country) return true;
  return reapplyCheck(auto, {
    evidence: proposal.support,
    stoodOn: fillStoodOn(auto),
    at: Date.parse(at),
  }).ok;
}

/** What a new fill keeps from the withdrawn one of the same country: flaps and peak reports. */
export function originFillHistory(drone: Drone, country: string, reports: number) {
  const past = drone.originAuto;
  return past?.revokedAt && countryCode(past.origin) === country
    ? carriedHistory(past, reports)
    : {};
}
