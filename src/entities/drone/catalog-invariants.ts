import { countryCode } from "@/entities/normalization/country";
import { aliasFold } from "./alias-policy";
import { aliasNamesEntry } from "./catalog-names";
import { familyAutoInForce, familyClassGate } from "./family-class";
import { canonicalId } from "./identity-group";
import { phoneticKey } from "./name-key";
import {
  importContradicted,
  manufacturerFillHolds,
  ORIGIN_MIN_SUPPORT,
  originTally,
  originUnsupported,
  reportFillHolds,
  type OriginEvidence,
} from "./origin-audit";
import { organisationIndex } from "./organisation-country";
import { isRelationActive, lineage, relationProblem, storedEdges } from "./system-hierarchy";
import type { Drone, SystemRelationClaim } from "./types";
import { strayMarkers } from "./verification-held";

/**
 * What must stay true of the catalogue however it got there, checked nightly by
 * shared/infra/identity/invariants.server.ts (docs/self-healing-identity-plan.md, section 9).
 * Pure and read-only: it names a violation and, from the markers on the data, the autonomous
 * decision that made it possible. An analyst's decision is never blamed: a violation only
 * analysts made, or that no marker explains, has no owner and is reported, not fixed.
 *
 * `stored` is the stored documents (markers and redirects live there); `view` is the catalogue as
 * readers see it (`catalogueView(stored)`), where a merge group is one entry.
 */

export const INVARIANT_NAMES = [
  "alias_one_group",
  "relation_problem",
  "distinct_in_group",
  "variant_in_group",
  "origin_unsupported",
  "family_unsupported",
  "phonetic_twin",
  "distinct_auto_in_group",
  "held_marker_stray",
] as const;
export type InvariantName = (typeof INVARIANT_NAMES)[number];

/** The autonomous decision to take back, in the terms of the loop that made it. */
export interface Owner {
  kind: "alias" | "relation" | "merge" | "origin" | "family" | "distinct";
  /** The stored document that carries the decision (the donor, for a merge). */
  droneId: string;
  /**
   * The alias or relation claim; for a "two systems" mark, the other entry of the pair. Absent for a
   * merge, an origin fill and a family class.
   */
  claimId?: string;
  /**
   * An origin fill made when reports were counted, taken back because they are fewer independent
   * sources than a fill needs: the rule changed, the loop did not err.
   */
  recount?: true;
}

export interface Violation {
  invariant: InvariantName;
  /** The entries involved, sorted. */
  targets: string[];
  detail: string;
  owner?: Owner;
}

/** A decision with the time it was made: what blame sorts by, newest first. */
interface Candidate {
  at: string;
  owner: Owner;
}

const newest = (candidates: readonly Candidate[]): Owner | undefined =>
  [...candidates].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || 0)[0]?.owner;

const sorted = (ids: Iterable<string>) => [...new Set(ids)].sort();

const aliasAuto = (c: { auto?: { revokedAt?: string }; review?: unknown }) =>
  !!c.auto && !c.auto.revokedAt && !c.review;

const relationAuto = (r: SystemRelationClaim) => !!r.auto && !r.auto.revokedAt && !r.review;

/** An automatic merge still in force on this document. */
const autoMerge = (d: Drone) =>
  !!d.mergedInto &&
  d.mergedBy === "auto" &&
  !!d.mergeAuto &&
  !d.mergeAuto.revokedAt &&
  !d.mergeReview;

export function catalogInvariants(
  stored: readonly Drone[],
  view: readonly Drone[],
  /** What the origin count may know (origin-audit.ts); without it an outlet is what counts. */
  opts: {
    origin?: OriginEvidence;
    /**
     * The verifier pass paths held now (verification-held.ts). Given, no claim may carry a held
     * marker for a rule outside it. Without it the check is skipped: a caller that cannot read the
     * ledger must not call every marker stray.
     */
    held?: ReadonlySet<string>;
  } = {},
): Violation[] {
  const byId = new Map(stored.map((d) => [d.id, d]));
  const group = (id: string) => canonicalId(id, byId);
  const out: Violation[] = [];

  // The automatic merges on the way from `id` up to (not including) `stop`.
  const mergesBelow = (id: string, stop: Set<string>): Candidate[] => {
    const found: Candidate[] = [];
    const seen = new Set<string>();
    let at: Drone | undefined = byId.get(id);
    while (at && !stop.has(at.id) && !seen.has(at.id) && at.mergedInto) {
      seen.add(at.id);
      if (autoMerge(at))
        found.push({
          at: at.mergedAt ?? at.mergeAuto!.at,
          owner: { kind: "merge", droneId: at.id },
        });
      at = byId.get(at.mergedInto);
    }
    return found;
  };
  /** The merges that put `a` and `b` into one group: those on either one's way up to where they meet. */
  const joiningMerges = (a: string, b: string): Candidate[] => {
    const above = (id: string) => {
      const chain = new Set<string>();
      let at = byId.get(id);
      while (at && !chain.has(at.id)) {
        chain.add(at.id);
        at = at.mergedInto ? byId.get(at.mergedInto) : undefined;
      }
      return chain;
    };
    const ofA = above(a);
    const ofB = above(b);
    const shared = new Set([...ofA].filter((id) => ofB.has(id)));
    return [...mergesBelow(a, shared), ...mergesBelow(b, shared)];
  };

  /** Where the alias loop stands on a shared name (alias-demotion.ts), for one nobody owns. */
  const undecidedAlias = (holders: readonly { drone: Drone; claimId: string }[]): string => {
    const names = [...new Set(holders.map((h) => h.drone.name))].join(", ");
    const read = holders
      .flatMap((h) => h.drone.aliasClaims!.find((c) => c.id === h.claimId)?.nameCheckedAt ?? [])
      .sort()
      .at(-1);
    return read
      ? `${names}; read on ${read.slice(0, 10)}, and neither the catalogue nor two independent sources settle whose it is`
      : `${names}; the alias loop has not read it yet`;
  };

  const entries = new Map(view.map((v) => [v.id, v]));
  // (a) A verified alias belongs to one identity group only. One that names nothing where it is
  // stored (a month, a class word, the bare family name) files no report there, so it is no clash.
  const aliasHolders = new Map<string, { group: string; drone: Drone; claimId: string }[]>();
  for (const d of stored)
    for (const c of d.aliasClaims ?? []) {
      if (c.status !== "verified" || !aliasNamesEntry(c.alias, entries.get(group(d.id)) ?? d))
        continue;
      const fold = aliasFold(c.alias);
      if (!fold) continue;
      aliasHolders.set(fold, [
        ...(aliasHolders.get(fold) ?? []),
        { group: group(d.id), drone: d, claimId: c.id },
      ]);
    }
  for (const [fold, holders] of aliasHolders) {
    if (new Set(holders.map((h) => h.group)).size < 2) continue;
    const auto = holders.flatMap((h) => {
      const claim = h.drone.aliasClaims!.find((c) => c.id === h.claimId)!;
      return aliasAuto(claim)
        ? [
            {
              at: claim.auto!.at,
              owner: { kind: "alias", droneId: h.drone.id, claimId: claim.id },
            } as Candidate,
          ]
        : [];
    });
    const owner = newest(auto);
    out.push({
      invariant: "alias_one_group",
      targets: sorted(holders.map((h) => h.drone.id)),
      detail:
        `"${fold}" is a verified alias in ${new Set(holders.map((h) => h.group)).size} identity groups` +
        (owner ? "" : `: ${undecidedAlias(holders)}`),
      ...(owner ? { owner } : {}),
    });
  }

  // (b) No active relation is a cycle or a second family, read on the merged catalogue.
  const entryOf = (id: string) => view.find((v) => v.id === group(id));
  const holderOf = (v: Drone, claim: SystemRelationClaim): Drone | undefined =>
    (v.viewOf ?? [v.id])
      .map((id) => byId.get(id))
      .find((m) => m?.relations?.some((r) => r.id === claim.id && r.kind === claim.kind));
  const flagged = new Map<
    string,
    { targets: Set<string>; problems: Set<string>; owners: Candidate[] }
  >();
  for (const d of stored)
    for (const r of d.relations ?? []) {
      if (!isRelationActive(r)) continue;
      const source = entryOf(d.id);
      const target = entryOf(r.targetSystemId);
      if (!source || !target || source.id === target.id) continue;
      const { variantOfId, ...rest } = source;
      const dropsLegacy = r.kind === "variant_of" && variantOfId === target.id;
      const without: Drone = {
        ...rest,
        ...(variantOfId && !dropsLegacy ? { variantOfId } : {}),
        relations: (source.relations ?? []).filter(
          (x) => !(x.id === r.id && group(x.targetSystemId) === target.id),
        ),
      };
      const problem = relationProblem(without, target, r.kind, view);
      // A duplicate of what the entry also says another way is not a violation.
      if (!problem || problem === "this relation already exists") continue;
      // The relations that make the problem: this one, and for a cycle the chain back to the source.
      const involved: { holder: Drone; claim: SystemRelationClaim }[] = [];
      const addClaim = (v: Drone, claim: SystemRelationClaim | undefined) => {
        const holder = claim ? holderOf(v, claim) : undefined;
        if (claim && holder) involved.push({ holder, claim });
      };
      addClaim(source, r);
      if (/already descends/.test(problem)) {
        const chain = [target, ...lineage(target, view)];
        const end = chain.findIndex((x) => x.id === source.id);
        for (let i = 0; i < (end < 0 ? chain.length - 1 : end); i++) {
          const next = chain[i + 1];
          const edge = storedEdges(chain[i]!).find(
            (e) => e.to === next?.id && (e.kind === "variant_of" || e.kind === "derived_from"),
          );
          addClaim(chain[i]!, edge?.claim);
        }
      } else if (/already a variant of another/.test(problem)) {
        for (const e of storedEdges(without).filter((x) => x.kind === "variant_of"))
          addClaim(source, e.claim);
      }
      const key =
        sorted(involved.map((i) => `${i.holder.id}/${i.claim.id}`)).join("|") || `${d.id}/${r.id}`;
      const entry = flagged.get(key) ?? { targets: new Set(), problems: new Set(), owners: [] };
      entry.targets.add(d.id).add(r.targetSystemId);
      entry.problems.add(problem);
      for (const i of involved)
        if (relationAuto(i.claim))
          entry.owners.push({
            at: i.claim.auto!.at,
            owner: { kind: "relation", droneId: i.holder.id, claimId: i.claim.id },
          });
      flagged.set(key, entry);
    }
  for (const e of flagged.values()) {
    const owner = newest(e.owners);
    out.push({
      invariant: "relation_problem",
      targets: sorted(e.targets),
      detail: [...e.problems].join("; "),
      ...(owner ? { owner } : {}),
    });
  }

  // (c) No pair an analyst marked "different systems" sits in one merge group.
  const seenPairs = new Set<string>();
  for (const d of stored)
    for (const other of d.distinctFrom ?? []) {
      if (other === d.id || !byId.has(other) || group(other) !== group(d.id)) continue;
      const pair = sorted([d.id, other]);
      if (seenPairs.has(pair.join("|"))) continue;
      seenPairs.add(pair.join("|"));
      const owner = newest(joiningMerges(pair[0]!, pair[1]!));
      out.push({
        invariant: "distinct_in_group",
        targets: pair,
        detail: `${byId.get(pair[0]!)!.name} and ${byId.get(pair[1]!)!.name} are marked as different systems and are in one merge group`,
        ...(owner ? { owner } : {}),
      });
    }

  // (d) No active variant_of joins two members of one group.
  const seenEdges = new Set<string>();
  for (const d of stored)
    for (const e of storedEdges(d)) {
      if (e.kind !== "variant_of" || e.to === d.id || !byId.has(e.to)) continue;
      if (group(e.to) !== group(d.id)) continue;
      const key = `${d.id}>${e.to}`;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      const candidates: Candidate[] = [...joiningMerges(d.id, e.to)];
      if (e.claim && relationAuto(e.claim))
        candidates.push({
          at: e.claim.auto!.at,
          owner: { kind: "relation", droneId: d.id, claimId: e.claim.id },
        });
      const owner = newest(candidates);
      out.push({
        invariant: "variant_in_group",
        targets: sorted([d.id, e.to]),
        detail: `${d.name} is a variant of ${byId.get(e.to)!.name}, and both are one merge group`,
        ...(owner ? { owner } : {}),
      });
    }

  // (e) A stored origin the reports are on record for has something behind it: a report, the
  // entry's own import, its maker or an analyst.
  const orgs = organisationIndex(stored);
  const members = new Map<string, Drone[]>();
  for (const d of stored) members.set(group(d.id), [...(members.get(group(d.id)) ?? []), d]);
  const noReport = new Set<string>();
  for (const d of stored) {
    const against = importContradicted(d);
    if (against)
      out.push({
        invariant: "origin_unsupported",
        targets: [d.id],
        detail: `${d.name} was imported with origin ${countryCode(d.origin)}, and all ${against.support} independent sources that name a country give ${against.country}`,
      });
    if (!originUnsupported(d, orgs, members.get(group(d.id)))) continue;
    const code = countryCode(d.origin);
    // A fill read from the manufacturer rests on the maker's systems, checked just below.
    if (d.originAuto?.basis && !d.originAuto.revokedAt) continue;
    const fill = d.originAuto;
    const owner: Owner | undefined =
      fill && !fill.revokedAt && countryCode(fill.origin) === code
        ? { kind: "origin", droneId: d.id }
        : undefined;
    noReport.add(d.id);
    out.push({
      invariant: "origin_unsupported",
      targets: [d.id],
      detail: `${d.name} has origin ${code} and none of its ${d.originClaims?.length ?? 0} origin report(s) gives it, nor its import or its maker`,
      ...(owner ? { owner } : {}),
    });
  }

  // (e2) A country read from the manufacturer still has the basis it was read from: the maker's
  // other systems share it, and no report gives another country.
  for (const d of stored) {
    const fill = d.originAuto;
    if (!fill?.basis || fill.revokedAt || d.originReview?.origin) continue;
    if (manufacturerFillHolds(d, orgs)) continue;
    out.push({
      invariant: "origin_unsupported",
      targets: [d.id],
      detail: `${d.name} has origin ${fill.origin} read from ${fill.basis.manufacturer}, whose other systems no longer support it`,
      owner: { kind: "origin", droneId: d.id },
    });
  }

  // (g) A family the system classed has the variants it rests on, and no numbered name. The loop
  // rechecks the reports daily; this catches what the catalogue alone shows sooner (a variant
  // unlinked, an entry renamed).
  for (const d of stored) {
    if (!familyAutoInForce(d)) continue;
    const entry = view.find((v) => v.id === d.id);
    if (!entry) continue;
    const gate = familyClassGate(entry, view, undefined);
    const broken = gate.blocks.filter((b) => !b.startsWith("already classed"));
    if (!broken.length) continue;
    out.push({
      invariant: "family_unsupported",
      targets: [d.id],
      detail: `${d.name} is classed a family by the system and ${broken.join("; ")}`,
      owner: { kind: "family", droneId: d.id },
    });
  }

  // (f) Two canonical names share a phonetic key and are not marked distinct: a merge candidate.
  const byKey = new Map<string, Drone[]>();
  for (const v of view) {
    const key = phoneticKey(v.name);
    if (key.length >= 3) byKey.set(key, [...(byKey.get(key) ?? []), v]);
  }
  const distinct = (a: Drone, b: Drone) =>
    [a, b].some((x, i) => {
      const o = i === 0 ? b : a;
      return (x.distinctFrom ?? []).some((id) => group(id) === o.id);
    });
  for (const [key, twins] of byKey) {
    if (twins.length < 2) continue;
    const open = twins.filter((a) => twins.some((b) => b !== a && !distinct(a, b)));
    if (open.length < 2) continue;
    out.push({
      invariant: "phonetic_twin",
      targets: sorted(open.map((t) => t.id)),
      detail: `${open.map((t) => t.name).join(", ")} share the phonetic key "${key}"`,
    });
  }

  // (h) A pair the system marked "two systems" is not one merge group. An analyst merged it (the
  // mark yields: the analyst outranks it), or the groups met some other way; either way the mark
  // is the system's own decision and is the one taken back.
  const markedPairs = new Set<string>();
  for (const d of stored)
    for (const m of d.distinctAuto ?? []) {
      const other = byId.get(m.with);
      if (!other || other.id === d.id || group(other.id) !== group(d.id)) continue;
      const pair = sorted([d.id, other.id]);
      if (markedPairs.has(pair.join("|"))) continue;
      markedPairs.add(pair.join("|"));
      out.push({
        invariant: "distinct_auto_in_group",
        targets: pair,
        detail: `${byId.get(pair[0]!)!.name} and ${byId.get(pair[1]!)!.name} are marked as two systems by the system's own review and are in one merge group`,
        owner: { kind: "distinct", droneId: d.id, claimId: other.id },
      });
    }

  // (e3) A country the repair filled from the reports still has the independent sources a fill
  // needs: two reports that are one outlet, one text or one echo network are one source. Last, so
  // a backlog of these never crowds out another invariant's withdrawals. A fill made before
  // sources were counted is a recount, not a wrong decision of the loop: its owner says so, and
  // the withdrawal is recorded without counting against the loop's cap.
  for (const d of stored) {
    const others = members.get(group(d.id))?.filter((m) => m.id !== d.id);
    const evidence = { ...opts.origin, orgs, group: others };
    if (noReport.has(d.id) || reportFillHolds(d, evidence)) continue;
    const fill = d.originAuto!;
    const code = countryCode(fill.origin);
    // What stands against a majority is counted as it was: every source, a witness or not.
    const tally = originTally(d, evidence, fill.against ? "blocker" : "witness");
    const have = tally.find((t) => t.country === code)?.count ?? 0;
    out.push({
      invariant: "origin_unsupported",
      targets: [d.id],
      detail: fill.against
        ? `${d.name} has origin ${code} by a clear majority of the reports, and its sources, its maker or an entry merged into it no longer bear that out: ${tally.map((t) => `${t.country} ${t.count}`).join(", ")} independent source(s)`
        : `${d.name} has origin ${code} filled from the reports, and ${have} independent source(s) give it where a fill needs ${ORIGIN_MIN_SUPPORT}`,
      owner: {
        kind: "origin",
        droneId: d.id,
        ...(fill.counted === "sources" ? {} : { recount: true as const }),
      },
    });
  }

  // A held marker the held set does not allow: the hourly verification run puts markers on and
  // takes them off, so one that stands at this hour is a run that did not finish, or a path whose
  // hold ended in the last hour. No decision of the identity loops owns it, so it is reported, and
  // the next hourly run is what fixes it.
  if (opts.held) {
    const byDrone = new Map<string, number>();
    for (const s of strayMarkers(stored, opts.held))
      byDrone.set(s.droneId, (byDrone.get(s.droneId) ?? 0) + 1);
    for (const [id, n] of byDrone)
      out.push({
        invariant: "held_marker_stray",
        targets: [id],
        detail: `${n} claim(s) of ${byId.get(id)?.name ?? id} carry a verifier path-hold marker that no held path allows`,
      });
  }

  return out;
}
