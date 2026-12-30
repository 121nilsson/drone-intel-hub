import type { AliasClaim, Drone, DroneReference, SpecAttribute, SpecClaim } from "./types";
import { aliasClaimsFromList, claimsToAliases } from "./alias-claims";
import { aliasFold, isProductionStandard } from "./alias-policy";
import { withActivity } from "./activity";
import { withReportedEvents } from "./reported-events";
import { canonicalJsonStringify } from "./claim-fingerprint";
import { sameAttribute } from "./spec-engine";
import { componentKey } from "./component-key";
import { partSays, sameMaker } from "./named-part";
import { addObservations } from "./observation-sources";
import { uniteOrganizationLinks, uniteRelationCitations } from "./link-citations";
import { cleanRelations } from "./system-hierarchy";
import { mergeLinks } from "@/entities/normalization/apply";

/**
 * Merge groups. A merge sets `donor.mergedInto = keeper.id` and moves nothing: the donor keeps its
 * own claims, aliases and relations. Readers see the group as one entry, built here, and writers
 * keep working on the stored documents. Pure, and tolerant: a bad record is shown, never thrown on.
 */

/** The entry `id` answers to: follows `mergedInto`. A cycle resolves to its lowest id, a dangling target stops. */
export function canonicalId(id: string, byId: ReadonlyMap<string, Drone>): string {
  const path = [id];
  let at = id;
  for (;;) {
    const next = byId.get(at)?.mergedInto;
    if (!next || next === at || !byId.has(next)) return at;
    const loop = path.indexOf(next);
    if (loop >= 0) return path.slice(loop).sort()[0]!;
    path.push(next);
    at = next;
  }
}

const byIdOf = (catalog: readonly Drone[]) => new Map(catalog.map((d) => [d.id, d]));

/** Whether any entry is retired into another: the fast path every reader takes first. */
export const hasMerges = (catalog: readonly Drone[]) => catalog.some((d) => d.mergedInto);

/**
 * A retirement by the system that is in force (entities/drone/entry-retirement.ts): the entry is
 * left out of the view, with every claim still on its stored document.
 */
export const retiredInForce = (d: Drone): boolean =>
  !!d.retiredAuto && !d.retiredAuto.revokedAt && !d.retireReview;

/** Whether any entry is retired by the system: the other half of the fast path. */
export const hasRetired = (catalog: readonly Drone[]) => catalog.some(retiredInForce);

/** The canonical entry first, then the entries retired into it, oldest merge first. */
export function groupMembers(id: string, catalog: readonly Drone[]): Drone[] {
  const byId = byIdOf(catalog);
  const root = canonicalId(id, byId);
  const head = byId.get(root);
  if (!head) return [];
  const donors = catalog
    .filter((d) => d.id !== root && canonicalId(d.id, byId) === root)
    .sort((a, b) => (a.mergedAt ?? "").localeCompare(b.mergedAt ?? "") || a.id.localeCompare(b.id));
  return [head, ...donors];
}

/** The stored document that holds a spec claim, an alias claim or a relation claim, in a group. */
export function ownerOf(
  claimId: string,
  members: readonly Drone[],
): { drone: Drone; kind: "spec" | "alias" | "relation" } | undefined {
  for (const drone of members) {
    if (drone.specs.some((s) => s.claims.some((c) => c.id === claimId)))
      return { drone, kind: "spec" };
    if (drone.aliasClaims?.some((c) => c.id === claimId)) return { drone, kind: "alias" };
    if (drone.relations?.some((r) => r.id === claimId)) return { drone, kind: "relation" };
  }
  return undefined;
}

export const isVirtual = (d: Drone) => d.viewOf !== undefined;

const uniq = <T>(list: readonly T[]) => [...new Set(list)];
const json = canonicalJsonStringify;

function firstOf<T>(
  head: T | undefined,
  donors: readonly (T | undefined)[],
  bad?: (v: T) => boolean,
) {
  const ok = (v: T | undefined): v is T => v !== undefined && v !== null && !(bad && bad(v));
  return ok(head) ? head : donors.find(ok);
}

/**
 * Which copy of a claim two members both hold the view shows: an analyst's verdict outranks none,
 * and of two verdicts the later one stands, so a rejection on a donor is never hidden.
 */
const preferCopy = (held: SpecClaim, other: SpecClaim) =>
  !!other.review && (!held.review || Date.parse(other.review.at) > Date.parse(held.review.at));

/** Specs of every member as one list: rows that measure the same thing join, claims are kept once. */
function unionSpecs(members: readonly Drone[]): SpecAttribute[] {
  const rows: SpecAttribute[] = [];
  const seen = new Map<string, { row: SpecAttribute; index: number }>();
  members.forEach((m, i) => {
    for (const source of m.specs ?? []) {
      const hit =
        i === 0
          ? undefined
          : rows.find(
              (r) =>
                sameAttribute(r, source) &&
                r.unit === source.unit &&
                r.canonicalUnit === source.canonicalUnit,
            );
      const row: SpecAttribute = hit ?? { ...source, claims: [] };
      if (!hit) rows.push(row);
      for (const claim of source.claims ?? []) {
        if (claim.id) {
          const held = seen.get(claim.id);
          if (held) {
            const kept = held.row.claims[held.index]!;
            if (preferCopy(kept, claim as SpecClaim))
              held.row.claims[held.index] = claim as SpecClaim;
            continue;
          }
          seen.set(claim.id, { row, index: row.claims.length });
        }
        row.claims.push(claim as SpecClaim);
      }
    }
  });
  return rows;
}

/**
 * The aliases of every member, one claim per folded name. A donor's own name is verified: the merge
 * said it is this system. A candidate a member holds of that name does not stand in its way. "Reaper" waited
 * as an alias of MQ-9 Reaper because it was another entry's name, and once that entry was merged in the
 * group did not answer to it. Only an analyst's verdict on the name outranks the merge, on whichever member it was
 * given (the latest, where there are several), and a bare "Block 5" is no name to carry over. The stored candidate is not touched: a merge taken back leaves it waiting as it was.
 */
function unionAliasClaims(members: readonly Drone[]): AliasClaim[] {
  const [head, ...donors] = members as [Drone, ...Drone[]];
  const claims: AliasClaim[] = [
    ...(head.aliasClaims ?? aliasClaimsFromList(head.aliases, head.name, head.cyrillic)),
  ];
  const held = new Set(claims.map((c) => c.id));
  const add = (c: AliasClaim) => {
    if (held.has(c.id)) return;
    held.add(c.id);
    claims.push(c);
  };
  for (const d of donors) {
    for (const c of d.aliasClaims ?? aliasClaimsFromList(d.aliases, d.name, d.cyrillic)) add(c);
    // The donor's own name is a name the keeper now answers to.
    const fold = aliasFold(d.name);
    if (!fold || d.name.toLowerCase() === head.name.toLowerCase()) continue;
    if (isProductionStandard(d.name)) continue;
    const id = `alias-${fold}`;
    const ruled = members
      .flatMap((m) => m.aliasClaims ?? [])
      .filter((c) => c.id === id && c.review)
      .sort((a, b) => Date.parse(b.review!.at) - Date.parse(a.review!.at))[0];
    const own: AliasClaim = ruled ?? {
      id,
      alias: d.name,
      status: "verified",
      kind: "legacy",
      firstSeen: d.createdAt,
    };
    const i = claims.findIndex((c) => c.id === id);
    if (i < 0) add(own);
    else if (ruled || claims[i]!.status !== "verified") claims[i] = own;
  }
  return claims;
}

function unionReference(members: readonly Drone[]): DroneReference | undefined {
  const refs = members.map((m) => m.reference).filter((r): r is DroneReference => !!r);
  const [first, ...rest] = refs;
  if (!first) return undefined;
  const alsoIds = uniq([first.wikidataId, ...refs.flatMap((r) => [r.wikidataId, ...r.alsoIds])])
    .filter((id) => id !== first.wikidataId)
    .sort();
  return rest.length || first.alsoIds.length ? { ...first, alsoIds } : first;
}

const dedupe = <T>(items: readonly T[], key: (t: T) => string) => {
  const seen = new Set<string>();
  return items.filter((t) => {
    const k = key(t);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

const time = (iso: string | undefined) => {
  const t = Date.parse(iso ?? "");
  return Number.isNaN(t) ? undefined : t;
};

/**
 * One entry from a merge group: the canonical entry (first) with what the donors hold added on.
 * The canonical entry's own values win; a donor fills what it leaves empty. Claims are unioned and
 * deduplicated by id and nothing throws, so a conflicting record cannot break a page. Relations
 * between members are dropped and every id is the canonical one. The result carries `viewOf`.
 */
export function virtualEntry(
  members: readonly Drone[],
  canon: (id: string) => string = (id) => id,
  /** Whether a canonical id is an entry the system retired: links to it are dropped. */
  gone: (id: string) => boolean = () => false,
): Drone {
  const [head, ...donors] = members as [Drone, ...Drone[]];
  const self = head.id;
  const ids = new Set(members.map((m) => m.id));
  const target = (id: string) => canon(id);
  const outside = (id: string) => !ids.has(id) && target(id) !== self && !gone(target(id));
  const mapIds = (list: readonly string[]) => uniq(list.map(target)).filter(outside);
  const all = (pick: (d: Drone) => readonly string[] | undefined) =>
    members.flatMap((m) => pick(m) ?? []);

  const aliasClaims = unionAliasClaims(members);
  const summary = members.reduce(
    (best, m) => ((m.summary?.length ?? 0) > (best?.summary?.length ?? 0) ? m : best),
    head,
  );
  const activity = members.reduce<Drone["activity"]>(
    (acc, m) => withActivity(acc, m.activity ?? []),
    undefined,
  );
  const reportedEvents = members.reduce<Drone["reportedEvents"]>(
    (acc, m) => (m.reportedEvents?.length ? withReportedEvents(acc, m.reportedEvents) : acc),
    undefined,
  );
  const originClaims = dedupe(
    members.flatMap((m) => m.originClaims ?? []),
    json,
  );
  const reviewFailedAt = members
    .flatMap((m) => m.identityReviewFailedAt ?? [])
    .sort()
    .at(-1);
  const identityReview = members
    .map((m) => m.identityReview)
    .filter((r): r is NonNullable<Drone["identityReview"]> => !!r)
    .sort((a, b) => (time(b.at) ?? 0) - (time(a.at) ?? 0))[0];
  const links = uniteOrganizationLinks(members.flatMap((m) => m.organizationLinks ?? []));
  const relationCitations = uniteRelationCitations(
    members
      .flatMap((m) => m.relationCitations ?? [])
      .map((c) => ({ ...c, targetSystemId: target(c.targetSystemId) }))
      .filter((c) => outside(c.targetSystemId)),
  );
  const relations = members.some((m) => m.relations)
    ? cleanRelations(
        self,
        members
          .flatMap((m) => m.relations ?? [])
          .map((r) => ({ ...r, targetSystemId: target(r.targetSystemId) }))
          .filter((r) => !ids.has(r.targetSystemId) && !gone(r.targetSystemId)),
      )
    : undefined;
  const variantOfId = firstOf(
    head.variantOfId ? target(head.variantOfId) : undefined,
    donors.map((d) => (d.variantOfId ? target(d.variantOfId) : undefined)),
    (id) => !outside(id),
  );
  const created = members.map((m) => time(m.createdAt)).filter((t): t is number => t !== undefined);
  const updated = members.map((m) => time(m.updatedAt)).filter((t): t is number => t !== undefined);
  const reference = unionReference(members);
  // The analyst's latest word on origin, on whichever member it was given, decides the origin shown.
  const reviewedOrigin = members
    .filter((m) => m.originReview)
    .reduce<Drone | undefined>(
      (best, m) =>
        !best || Date.parse(m.originReview!.at) > Date.parse(best.originReview!.at) ? m : best,
      undefined,
    );
  const originReview = reviewedOrigin?.originReview;
  const manufacturer = firstOf(
    head.manufacturer,
    donors.map((d) => d.manufacturer),
    (v) => !v,
  );
  const cyrillic = firstOf(
    head.cyrillic,
    donors.map((d) => d.cyrillic),
    (v) => !v,
  );
  const systemClass = firstOf(
    head.systemClass,
    donors.map((d) => d.systemClass),
  );
  const flightProfile = firstOf(
    head.flightProfile,
    donors.map((d) => d.flightProfile),
  );
  const propulsionId = firstOf(
    head.propulsionId,
    donors.map((d) => d.propulsionId),
  );
  const installation = firstOf(
    head.installation,
    donors.map((d) => d.installation),
  );
  const installationId = firstOf(
    head.installationId,
    donors.map((d) => d.installationId),
  );
  const english = summary.summaryEnglish;

  const {
    mergedInto: _into,
    mergedAt: _at,
    mergedBy: _by,
    mergeReason: _why,
    variantOfId: _variantOf,
    relations: _relations,
    relationCitations: _citations,
    distinctFrom: _distinct,
    ...stored
  } = head;
  void [_into, _at, _by, _why, _variantOf, _relations, _citations, _distinct];
  return {
    ...stored,
    ...(cyrillic ? { cyrillic } : {}),
    aliasClaims,
    aliases: claimsToAliases(aliasClaims, head.name, cyrillic),
    ...(activity?.length ? { activity } : {}),
    ...(reportedEvents?.length ? { reportedEvents } : {}),
    domain:
      firstOf(
        head.domain,
        donors.map((d) => d.domain),
        (v) => !v || v === "Multi",
      ) ?? "Multi",
    origin:
      reviewedOrigin?.originReview?.origin ||
      firstOf(
        head.origin,
        donors.map((d) => d.origin),
        (v) => !v || v === "??",
      ) ||
      "??",
    ...(manufacturer ? { manufacturer } : {}),
    operators: uniq(all((d) => d.operators)),
    propulsion:
      firstOf(
        head.propulsion,
        donors.map((d) => d.propulsion),
        (v) => !v || v === "Unknown",
      ) ?? "Unknown",
    ...(propulsionId ? { propulsionId } : {}),
    ...(installation ? { installation } : {}),
    ...(installationId ? { installationId } : {}),
    summary: summary.summary,
    ...(english ? { summaryEnglish: english } : {}),
    specs: unionSpecs(members),
    rf: members.reduce((rf, m) => mergeLinks(rf, m.rf ?? []), [] as Drone["rf"]),
    // One row per part, payload and sensor, with every member's posts on it.
    components: addObservations(
      [],
      // The reading that names the maker first, for those without a post, where the first stands.
      members.flatMap((m) => m.components ?? []).sort((a, b) => partSays(b) - partSays(a)),
      {
        key: componentKey,
        says: partSays,
        joins: (a, b) => sameMaker(a.manufacturer, b.manufacturer),
      },
    ),
    payloads: addObservations(
      [],
      members.flatMap((m) => m.payloads ?? []),
      { key: (p) => `${p.name}|${p.weightKg}` },
    ),
    sensors: addObservations(
      [],
      members.flatMap((m) => m.sensors ?? []),
      { key: (s) => `${s.name}|${s.model}` },
    ),
    evolution: dedupe(
      members.flatMap((m) => m.evolution ?? []),
      json,
    ).sort((a, b) => (time(a.date) ?? 0) - (time(b.date) ?? 0)),
    counterpartIds: mapIds(all((d) => d.counterpartIds)),
    ...(variantOfId ? { variantOfId } : {}),
    variantIds: mapIds(all((d) => d.variantIds)),
    ...(relations ? { relations } : {}),
    ...(relationCitations.length ? { relationCitations } : {}),
    ...(systemClass ? { systemClass } : {}),
    ...(flightProfile ? { flightProfile } : {}),
    ...(members.some((m) => m.distinctFrom)
      ? { distinctFrom: mapIds(all((d) => d.distinctFrom)) }
      : {}),
    ...(members.some((m) => m.distinctAuto?.length)
      ? { distinctAuto: members.flatMap((m) => m.distinctAuto ?? []) }
      : {}),
    ...(reference ? { reference } : {}),
    ...(originClaims.length ? { originClaims } : {}),
    ...(originReview ? { originReview } : {}),
    ...(identityReview ? { identityReview } : {}),
    ...(reviewFailedAt ? { identityReviewFailedAt: reviewFailedAt } : {}),
    ...(links.length ? { organizationLinks: links } : {}),
    createdAt: created.length ? new Date(Math.min(...created)).toISOString() : head.createdAt,
    updatedAt: updated.length ? new Date(Math.max(...updated)).toISOString() : head.updatedAt,
    viewOf: members.map((m) => m.id),
  };
}

/** Another entry's links with merged-away ids replaced by the entry they answer to. */
function canonicalLinks(
  d: Drone,
  canon: (id: string) => string,
  gone: (id: string) => boolean = () => false,
): Drone {
  const ids = [
    ...(d.relations ?? []).map((r) => r.targetSystemId),
    ...(d.relationCitations ?? []).map((c) => c.targetSystemId),
    ...(d.distinctFrom ?? []),
    ...d.counterpartIds,
    ...(d.variantOfId ? [d.variantOfId] : []),
    ...(d.variantIds ?? []),
  ];
  if (!ids.some((id) => canon(id) !== id || gone(canon(id)))) return d;
  const fix = (list: readonly string[]) =>
    uniq(list.map(canon)).filter((id) => id !== d.id && !gone(id));
  const { variantOfId, relations, relationCitations, distinctFrom, variantIds, ...rest } = d;
  const citations = uniteRelationCitations(
    (relationCitations ?? [])
      .map((c) => ({ ...c, targetSystemId: canon(c.targetSystemId) }))
      .filter((c) => c.targetSystemId !== d.id && !gone(c.targetSystemId)),
  );
  const parent = variantOfId ? canon(variantOfId) : undefined;
  return {
    ...rest,
    counterpartIds: fix(d.counterpartIds),
    ...(parent && parent !== d.id && !gone(parent) ? { variantOfId: parent } : {}),
    ...(variantIds ? { variantIds: fix(variantIds) } : {}),
    ...(distinctFrom ? { distinctFrom: fix(distinctFrom) } : {}),
    ...(relations
      ? {
          relations: cleanRelations(
            d.id,
            relations
              .map((r) => ({ ...r, targetSystemId: canon(r.targetSystemId) }))
              .filter((r) => !gone(r.targetSystemId)),
          ),
        }
      : {}),
    ...(citations.length ? { relationCitations: citations } : {}),
    viewOf: [d.id],
  };
}

/**
 * The catalogue as a reader sees it: each merge group is one entry, donors are not listed, and
 * every link points at a canonical id. With no merge it is the stored list itself. The one
 * implementation every repository and every reader uses.
 */
export function catalogueView(raw: readonly Drone[]): Drone[] {
  if (!hasMerges(raw) && !hasRetired(raw)) return raw as Drone[];
  const known = views.get(raw);
  if (known) return known;
  const view = buildView(raw);
  views.set(raw, view);
  return view;
}

/** One computed view per stored list: a repository hands out the same array until it changes. */
const views = new WeakMap<readonly Drone[], Drone[]>();

function buildView(raw: readonly Drone[]): Drone[] {
  const byId = byIdOf(raw);
  const canon = (id: string) => canonicalId(id, byId);
  // Only an entry that is its own root is retired as one; a retired donor stays in its group.
  const retired = new Set(
    raw.filter((d) => retiredInForce(d) && canon(d.id) === d.id).map((d) => d.id),
  );
  const gone = (id: string) => retired.has(id);
  const groups = new Map<string, Drone[]>();
  for (const d of raw) {
    const root = canon(d.id);
    if (root === d.id || gone(root)) continue;
    groups.set(root, [...(groups.get(root) ?? []), d]);
  }
  const out: Drone[] = [];
  for (const d of raw) {
    if (canon(d.id) !== d.id || gone(d.id)) continue;
    const donors = (groups.get(d.id) ?? []).sort(
      (a, b) => (a.mergedAt ?? "").localeCompare(b.mergedAt ?? "") || a.id.localeCompare(b.id),
    );
    out.push(
      donors.length ? virtualEntry([d, ...donors], canon, gone) : canonicalLinks(d, canon, gone),
    );
  }
  return out;
}
