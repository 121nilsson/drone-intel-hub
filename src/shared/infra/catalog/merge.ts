import type {
  AliasClaim,
  Drone,
  DroneReference,
  OrganizationLink,
  SpecAttribute,
  SpecClaim,
  SystemRelationClaim,
} from "@/entities/drone/types";
import {
  cleanRelations,
  isRelationActive,
  retargetRelations,
} from "@/entities/drone/system-hierarchy";
import { withActivity } from "@/entities/drone/activity";
import { withOriginClaim } from "@/entities/drone/origin-audit";
import { sameAttribute } from "@/entities/drone/spec-engine";
import { canonicalJsonStringify } from "@/entities/drone/claim-fingerprint";
import { mergeLinks } from "@/entities/normalization/apply";
import { aliasClaimsFromList, claimsToAliases } from "@/entities/drone/alias-claims";
import { aliasFold } from "@/entities/drone/alias-policy";
import {
  confirmedDrones,
  confirmedVersion,
  guardCatalogChange,
  linksTo,
  type CatalogDeps,
} from "./shared";

function mergeSpecs(kept: SpecAttribute[], donor: SpecAttribute[]) {
  const specs = kept.map((s) => ({ ...s, claims: [...s.claims] }));
  const seen = new Map<string, { spec: SpecAttribute; claim: SpecClaim }>();
  const incompatible = () =>
    new Error(
      "The same claim ID has conflicting records or placements. The systems were kept separate.",
    );
  for (const spec of specs) {
    for (const claim of spec.claims) {
      if (!claim.id) continue;
      if (seen.has(claim.id)) throw incompatible();
      seen.set(claim.id, { spec, claim });
    }
  }
  for (const source of donor) {
    const matches = specs.filter(
      (s) =>
        sameAttribute(s, source) &&
        // Move links are keyed by the original attribute. Keep that key addressable.
        (s.key === source.key || !source.claims.some((c) => c.movedFrom || c.review?.movedTo)) &&
        s.unit === source.unit &&
        s.canonicalUnit === source.canonicalUnit,
    );
    if (matches.length > 1)
      throw new Error(
        "A donor attribute matches several retained rows. The systems were kept separate.",
      );
    const spec = matches[0] ?? { ...source, claims: [] };
    if (!matches.length) specs.push(spec);
    for (const claim of source.claims) {
      // A donor without persisted IDs cannot be copied idempotently after a partial merge.
      if (!claim.id)
        throw new Error("The donor has a claim without a saved ID. Reload before merging.");
      const previous = seen.get(claim.id);
      if (previous) {
        if (
          previous.spec !== spec ||
          canonicalJsonStringify(previous.claim) !== canonicalJsonStringify(claim)
        )
          throw incompatible();
        continue;
      }
      seen.set(claim.id, { spec, claim });
      spec.claims.push(claim);
    }
  }
  return specs;
}

/**
 * The pure half of a merge: take two catalog entries and return the one that should remain.
 * Kept separate so a conflicting write can reapply the merge to the freshest stored copy.
 */
function mergeDronePair(keep: Drone, merge: Drone, reason?: string): Drone {
  const keepId = keep.id;
  const mergeId = merge.id;

  // 1. Merge metadata & descriptive fields
  const name =
    keep.name.startsWith("Uncataloged") && !merge.name.startsWith("Uncataloged")
      ? merge.name
      : keep.name;
  const cyrillic = keep.cyrillic || merge.cyrillic;
  const aliasClaims = pairAliasClaims(keep, merge, name, cyrillic);
  const aliases = claimsToAliases(aliasClaims, name, cyrillic);
  const domain = keep.domain && keep.domain !== "Multi" ? keep.domain : merge.domain || "Multi";
  const origin = keep.origin && keep.origin !== "??" ? keep.origin : merge.origin || "??";
  const manufacturer = keep.manufacturer || merge.manufacturer;
  const operators = [...new Set([...keep.operators, ...merge.operators])];
  const propulsion =
    keep.propulsion && keep.propulsion !== "Unknown"
      ? keep.propulsion
      : merge.propulsion || "Unknown";
  const summary =
    (keep.summary?.length ?? 0) >= (merge.summary?.length ?? 0) ? keep.summary : merge.summary;

  // 2. Merge specs preserving all claims and provenance
  const specs = mergeSpecs(keep.specs, merge.specs);

  // 3. Merge RF links
  const rf = mergeLinks(keep.rf, merge.rf);

  // 4. Merge supply components
  const components = [...keep.components];
  for (const comp of merge.components) {
    const exists = components.some(
      (c) =>
        c.part.toLowerCase() === comp.part.toLowerCase() &&
        c.manufacturer.toLowerCase() === comp.manufacturer.toLowerCase(),
    );
    if (!exists) components.push(comp);
  }

  // 5. Merge evolution history (sorted by date)
  const mergeEvolution = merge.evolution.map((e) => ({
    ...e,
    description: e.description.includes(merge.name)
      ? e.description
      : `[${merge.name}] ${e.description}`,
  }));
  const evolution = [
    ...keep.evolution,
    ...(mergeRecorded(keep, mergeId)
      ? []
      : [
          {
            date: new Date().toISOString(),
            kind: "other" as const,
            description:
              reason ||
              `Merged duplicate system '${merge.name}' (${mergeId}) into '${name}' (${keepId})`,
            source: "catalog-merge",
            mergedFromId: mergeId,
          },
        ]),
    ...mergeEvolution.filter(
      (entry) =>
        !keep.evolution.some(
          (current) => canonicalJsonStringify(current) === canonicalJsonStringify(entry),
        ),
    ),
  ].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  // 6. Merge counterpart IDs (cleaning up references to self and merged id)
  const counterpartIds = [...new Set([...keep.counterpartIds, ...merge.counterpartIds])].filter(
    (id) => id !== keepId && id !== mergeId,
  );

  const createdAt =
    keep.createdAt && merge.createdAt
      ? new Date(keep.createdAt) < new Date(merge.createdAt)
        ? keep.createdAt
        : merge.createdAt
      : keep.createdAt || merge.createdAt || new Date().toISOString();

  // Both entries' activity, each figure once: a merge must not lose what either one reported.
  const activity = withActivity(keep.activity, merge.activity ?? []);
  const result: Drone = {
    id: keepId,
    name,
    ...(cyrillic ? { cyrillic } : {}),
    aliases,
    aliasClaims,
    ...(activity.length ? { activity } : {}),
    domain,
    origin,
    ...(manufacturer ? { manufacturer } : {}),
    operators,
    propulsion,
    ...(keep.propulsionId || merge.propulsionId
      ? { propulsionId: keep.propulsionId ?? merge.propulsionId }
      : {}),
    ...(keep.installation || merge.installation
      ? { installation: keep.installation ?? merge.installation }
      : {}),
    ...(keep.installationId || merge.installationId
      ? { installationId: keep.installationId ?? merge.installationId }
      : {}),
    summary,
    specs,
    rf,
    components,
    payloads: [
      ...(keep.payloads ?? []),
      ...(merge.payloads ?? []).filter(
        (p) => !(keep.payloads ?? []).some((x) => x.name === p.name && x.weightKg === p.weightKg),
      ),
    ],
    sensors: [
      ...(keep.sensors ?? []),
      ...(merge.sensors ?? []).filter(
        (s) => !(keep.sensors ?? []).some((x) => x.name === s.name && x.model === s.model),
      ),
    ],
    evolution,
    counterpartIds,
    ...(keep.variantOfId || merge.variantOfId
      ? { variantOfId: keep.variantOfId ?? merge.variantOfId }
      : {}),
    variantIds: [...new Set([...(keep.variantIds ?? []), ...(merge.variantIds ?? [])])].filter(
      (id) => id !== keepId && id !== mergeId,
    ),
    // Both entries' typed relations, the merged-away id pointing at the one that remains.
    ...(keep.relations || merge.relations
      ? {
          relations: oneFamily(
            keep,
            cleanRelations(
              keepId,
              [...(keep.relations ?? []), ...(merge.relations ?? [])].map((r) =>
                r.targetSystemId === mergeId ? { ...r, targetSystemId: keepId } : r,
              ),
            ),
          ),
        }
      : {}),
    ...(keep.systemClass || merge.systemClass
      ? { systemClass: keep.systemClass ?? merge.systemClass }
      : {}),
    ...(keep.flightProfile || merge.flightProfile
      ? { flightProfile: keep.flightProfile ?? merge.flightProfile }
      : {}),
    // "Different systems" from either side still holds for the entry that remains.
    ...(keep.distinctFrom || merge.distinctFrom
      ? {
          distinctFrom: [
            ...new Set([...(keep.distinctFrom ?? []), ...(merge.distinctFrom ?? [])]),
          ].filter((id) => id !== keepId && id !== mergeId),
        }
      : {}),
    ...pairReference(keep.reference, merge.reference),
    ...pairIdentityFields(keep, merge, summary),
    // The AI brief describes the entry that remains; its fingerprint triggers a refresh.
    ...(keep.llmBrief ? { llmBrief: keep.llmBrief } : {}),
    ...(keep.llmSummary ? { llmSummary: keep.llmSummary } : {}),
    ...(keep.llmSummaryGeneratedAt ? { llmSummaryGeneratedAt: keep.llmSummaryGeneratedAt } : {}),
    ...(keep.llmSummaryFingerprint ? { llmSummaryFingerprint: keep.llmSummaryFingerprint } : {}),
    createdAt,
    updatedAt: new Date().toISOString(),
  };

  return result;
}

/**
 * The reference of the entry that remains. A different Wikidata id on the donor is the same
 * system under a second id, so it is kept in `alsoIds` and not lost.
 */
function pairReference(
  keep: DroneReference | undefined,
  merge: DroneReference | undefined,
): { reference?: DroneReference } {
  if (!keep) return merge ? { reference: merge } : {};
  if (!merge || merge.wikidataId === keep.wikidataId) return { reference: keep };
  const ids = [...keep.alsoIds, merge.wikidataId, ...merge.alsoIds];
  const alsoIds = [...new Set(ids)].filter((id) => id !== keep.wikidataId);
  return { reference: { ...keep, alsoIds } };
}

function newerReview<T extends { at: string }>(a: T | undefined, b: T | undefined) {
  if (!a || !b) return a ?? b;
  return new Date(b.at).getTime() > new Date(a.at).getTime() ? b : a;
}

/**
 * What a pair merge used to drop: origin reports, the analyst's origin verdict, the identity
 * review, organisation links and the English rendering of the summary that was kept. A claim
 * the kept entry already holds (same candidate, or identical) is not added twice, so reapplying
 * a merge to a fresher copy changes nothing.
 */
function pairIdentityFields(keep: Drone, merge: Drone, summary: string): Partial<Drone> {
  let withClaims: Drone = keep;
  for (const claim of merge.originClaims ?? []) {
    const identical = (withClaims.originClaims ?? []).some(
      (c) => canonicalJsonStringify(c) === canonicalJsonStringify(claim),
    );
    if (!identical) withClaims = withOriginClaim(withClaims, claim);
  }
  const originClaims = withClaims.originClaims;
  const originReview = keep.originReview ?? merge.originReview;
  const identityReview = newerReview(keep.identityReview, merge.identityReview);
  const links = new Map<string, OrganizationLink>();
  for (const link of [...(keep.organizationLinks ?? []), ...(merge.organizationLinks ?? [])]) {
    const key = `${link.organizationId}|${link.role}`;
    if (!links.has(key)) links.set(key, link);
  }
  const english = summary === keep.summary ? keep.summaryEnglish : merge.summaryEnglish;
  return {
    ...(originClaims?.length ? { originClaims } : {}),
    ...(originReview ? { originReview } : {}),
    ...(identityReview ? { identityReview } : {}),
    ...(links.size ? { organizationLinks: [...links.values()] } : {}),
    ...(english ? { summaryEnglish: english } : {}),
  };
}

/**
 * The alias claims the entry that remains answers to: its own claims (materialised from the
 * flat lists of pre-claim entries), the merged-away entry's claims added on, and its canonical
 * name as a legacy claim - what the flat union produced before, now carried per claim.
 */
function pairAliasClaims(keep: Drone, merge: Drone, name: string, cyrillic?: string): AliasClaim[] {
  const claims = [
    ...(keep.aliasClaims ?? aliasClaimsFromList(keep.aliases, keep.name, keep.cyrillic)),
  ];
  const held = new Set(claims.map((c) => c.id));
  for (const c of merge.aliasClaims ?? aliasClaimsFromList(merge.aliases, name, cyrillic)) {
    if (held.has(c.id)) continue;
    held.add(c.id);
    claims.push(c);
  }
  if (merge.name && merge.name.toLowerCase() !== name.toLowerCase()) {
    const fold = aliasFold(merge.name);
    if (fold && !held.has(`alias-${fold}`)) {
      claims.push({
        id: `alias-${fold}`,
        alias: merge.name,
        status: "verified",
        kind: "legacy",
        firstSeen: merge.createdAt,
      });
    }
  }
  return claims;
}

/**
 * The merged entry keeps one family - the kept entry's - as every other path does: a second
 * active variant_of from the entry merged away is dropped.
 */
function oneFamily(keep: Drone, relations: SystemRelationClaim[]): SystemRelationClaim[] {
  const family =
    (keep.relations ?? []).find((r) => r.kind === "variant_of" && isRelationActive(r))
      ?.targetSystemId ?? keep.variantOfId;
  if (!family) return relations;
  return relations.filter(
    (r) => !(r.kind === "variant_of" && isRelationActive(r) && r.targetSystemId !== family),
  );
}

/** Rewrite another entry's links from a merged-away id to the entry that remains. */
function relinkAfterMerge(doc: Drone, from: string, to: string, at: string): Drone {
  if (!linksTo(doc, from)) return doc;
  const { variantOfId, distinctFrom, ...rest } = retargetRelations(doc, from, to);
  const counterpartIds = [
    ...new Set(
      doc.counterpartIds.map((id) => (id === from ? to : id)).filter((id) => id !== doc.id),
    ),
  ];
  return {
    ...rest,
    counterpartIds,
    ...(variantOfId ? { variantOfId: variantOfId === from ? to : variantOfId } : {}),
    ...(distinctFrom
      ? {
          distinctFrom: [...new Set(distinctFrom.map((id) => (id === from ? to : id)))].filter(
            (id) => id !== doc.id,
          ),
        }
      : {}),
    ...(doc.variantIds
      ? { variantIds: [...new Set(doc.variantIds.map((id) => (id === from ? to : id)))] }
      : {}),
    updatedAt: at,
  };
}

function mergeRecorded(drone: Drone, donorId: string) {
  return drone.evolution.some(
    (event) => event.source === "catalog-merge" && event.mergedFromId === donorId,
  );
}

export async function mergeDrones(
  keepId: string,
  mergeId: string,
  d: Pick<CatalogDeps, "drones" | "candidates">,
  reason?: string,
): Promise<Drone | undefined> {
  if (keepId === mergeId) return undefined;
  const storage = confirmedDrones(d.drones);
  const [keep, donor] = await Promise.all([storage.read(keepId), storage.read(mergeId)]);
  if (!keep || (!donor && !mergeRecorded(keep.doc, mergeId))) return undefined;
  // "Different systems" is an analyst's verdict, from either side; a merge never overrides it.
  if (
    donor &&
    (keep.doc.distinctFrom?.includes(mergeId) || donor.doc.distinctFrom?.includes(keepId))
  )
    throw new Error(
      `${keep.doc.name} and ${donor.doc.name} are marked as different systems, so they were not merged.`,
    );
  let result = keep.doc;
  if (donor) {
    const guarded = guardCatalogChange(storage);
    result = await storage.edit(keepId, (fresh) => mergeDronePair(fresh, donor.doc, reason));
    try {
      const prerequisite = await confirmedVersion(storage, result);
      await guarded({ current: donor, prerequisite, replacement: null });
    } catch (error) {
      throw new Error(
        "The retained entry was saved. Donor removal could not be confirmed. External references were left in place. Review both entries before retrying.",
        { cause: error },
      );
    }
  }

  // Reference updates are resumable after a confirmed removal.
  const at = new Date().toISOString();
  try {
    for (const other of d.drones.list()) {
      if (other.id !== keepId && other.id !== mergeId && linksTo(other, mergeId)) {
        await storage.edit(other.id, (fresh) =>
          linksTo(fresh, mergeId) ? relinkAfterMerge(fresh, mergeId, keepId, at) : fresh,
        );
      }
    }
    if (d.candidates) {
      for (const c of d.candidates.list()) {
        if (c.resolvedInto === mergeId) {
          if (!d.candidates.editConfirmed)
            throw new Error("Candidate updates cannot be confirmed.");
          await d.candidates.editConfirmed(c.id, (fresh) =>
            fresh.resolvedInto === mergeId ? { ...fresh, resolvedInto: keepId } : fresh,
          );
        }
      }
    }
  } catch (error) {
    throw new Error(
      "The systems were merged, but some references could not be updated. Retry to finish updating references.",
      { cause: error },
    );
  }
  return result;
}
