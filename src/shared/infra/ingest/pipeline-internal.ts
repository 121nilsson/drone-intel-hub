import type { DispatchHashLineage } from "@/entities/dispatch/types";
import { MAX_MEDIA_PER_POST } from "@/entities/media/types";
import type { ClaimLineage, Drone, Extraction, SystemExtraction } from "@/entities/drone/types";
import { phoneticKey, phoneticText } from "@/entities/drone/name-key";
import { linkVariant } from "@/entities/drone/merge-intelligence";
import { canonicalId } from "@/entities/drone/identity-group";
import { linkCounterparts } from "@/entities/drone/relations";
import { entryMeant } from "@/entities/drone/shared-name";
import {
  citation,
  passageNamingBoth,
  withRelationCitations,
} from "@/entities/drone/link-citations";
import { catalogueOf } from "@/shared/infra/catalog-view";
import type { PipelineDeps } from "./pipeline-types";
import { mergeLinks, normalizeExtraction, toRFLink } from "@/entities/normalization/apply";
import type { TaxonomyTerm } from "@/entities/normalization/taxonomy";
import { getActiveRuleSnapshot } from "@/shared/contracts/rules";
import { PIPELINE_VERSION } from "./pipeline-version";

/** Collision keys strip punctuation and spacing, not just case: to a source document
 * "Shahed-136" and "Shahed 136" are the same system, and auto-promotion must not create a
 * duplicate catalog entry just because the source hyphenated differently than the catalog did.
 * The same goes for script and romanisation: "Ланцет-3" collides with "Lancet-3". */
export const collisionKey = (s: string) => phoneticKey(s);

/**
 * The engine and model that read a post, for every claim taken from it: a second reader has to be
 * a different model, and only a claim that names its extractor lets that be checked. Every merge
 * path stamps them through here, so a new field reaches all of them.
 */
export const readBy = (extraction: Pick<Extraction, "metadata">) => ({
  ...(extraction.metadata?.engine ? { extractionEngine: extraction.metadata.engine } : {}),
  ...(extraction.metadata?.model ? { model: extraction.metadata.model } : {}),
  // Only when more than one model read the post: a single model is already `model`.
  ...((extraction.metadata?.models?.length ?? 0) > 1
    ? { models: [...extraction.metadata!.models!] }
    : {}),
});

/**
 * The reading with each match on the entry its post means, where two entries have the name
 * (shared-name.ts). Never onto an entry the reading has a match on already: the two would be one.
 */
export function withEntryMeant(e: Extraction, post: string, catalog: readonly Drone[]): Extraction {
  const all = [e, ...(e.systems ?? []), ...(e.systemExtractions ?? [])];
  const ids = new Set(
    all.flatMap((s) => [s.matchId ?? [], ("variantOf" in s && s.variantOf) || []].flat()),
  );
  const taken = new Set(ids);
  const moves = new Map<string, string>();
  for (const id of ids) {
    const matched = catalog.find((d) => d.id === id);
    const meant = matched && entryMeant(matched, post, catalog);
    if (meant && meant !== matched && !taken.has(meant.id)) {
      moves.set(id, meant.id);
      taken.add(meant.id);
    }
  }
  if (!moves.size) return e;
  const moved = <T extends { matchId?: string; variantOf?: string }>(s: T): T => {
    const to = s.matchId && moves.get(s.matchId);
    const parent = s.variantOf && moves.get(s.variantOf);
    if (!to && !parent) return s;
    return { ...s, ...(to ? { matchId: to } : {}), ...(parent ? { variantOf: parent } : {}) };
  };
  return {
    ...moved(e),
    ...(e.systems ? { systems: e.systems.map(moved) } : {}),
    ...(e.systemExtractions ? { systemExtractions: e.systemExtractions.map(moved) } : {}),
  };
}

/**
 * What produced the claims of one extraction, for ClaimLineage. The rule version is read at merge
 * time, so it names the rules that were active when the claim was written, which is the set a
 * later audit needs; a rule edit made between reading a post and merging it is not visible here.
 */
export function lineageOf(
  extraction: Pick<Extraction, "metadata" | "name" | "matchId" | "systems">,
  opts: {
    contentHash?: string | undefined;
    hashProvenance?: DispatchHashLineage | undefined;
    origins?: readonly string[] | undefined;
    photos?: readonly string[] | undefined;
    injectionSuspect?: boolean | undefined;
  } = {},
): ClaimLineage {
  const system = extraction.systems?.find(
    (s) =>
      (extraction.matchId && s.matchId === extraction.matchId) ||
      (extraction.name && s.name === extraction.name),
  );
  const matchedName = system?.name ?? extraction.name;
  return {
    ...(extraction.metadata?.promptVersion
      ? { promptVersion: extraction.metadata.promptVersion }
      : {}),
    ...(extraction.metadata?.promptHash ? { promptHash: extraction.metadata.promptHash } : {}),
    pipelineVersion: PIPELINE_VERSION,
    rulesVersion: getActiveRuleSnapshot().version,
    ...(matchedName ? { matchedName } : {}),
    ...(system?.matchedVia ? { matchedVia: system.matchedVia } : {}),
    ...(opts.contentHash ? { contentHash: opts.contentHash } : {}),
    ...(opts.origins?.length ? { origins: [...opts.origins] } : {}),
    ...(opts.photos?.length ? { photos: opts.photos.slice(0, MAX_MEDIA_PER_POST) } : {}),
    ...(opts.injectionSuspect ? { injectionSuspect: true } : {}),
    ...(opts.contentHash !== undefined && opts.hashProvenance !== undefined
      ? { dispatchHash: opts.hashProvenance }
      : {}),
  };
}

/** Mark an extraction with why it came from a degraded tier, visible to the analyst in triage. */
export function annotate(extraction: Extraction, note: string): Extraction {
  return extraction.rationale
    ? { ...extraction, rationale: `${extraction.rationale} · ${note}` }
    : { ...extraction, rationale: note };
}

/**
 * A parser bug must not burn a dispatch attempt. The raw extraction is kept when normalization throws.
 * `terms` is the stored taxonomy (`PipelineDeps.taxonomies`); without it the seed terms are used, so
 * an alias mapped on the Taxonomy page would never reach a new report.
 */
export function applyNormalization(
  extraction: Extraction,
  terms?: readonly TaxonomyTerm[],
): ReturnType<typeof normalizeExtraction> {
  try {
    return normalizeExtraction(extraction, terms);
  } catch (err) {
    console.error("[normalize]", err);
    return { extraction, unknowns: [] };
  }
}

export function withNormalizedRf(drone: Drone, extraction: Extraction): Drone {
  const links = (extraction.rf ?? []).map(toRFLink);
  if (!links.length) return drone;
  return { ...drone, rf: mergeLinks(drone.rf, links) };
}

/** Gain counterpart links on an already-stored copy, preserving whatever else it now carries. */
function withCounterparts(doc: Drone, ids: readonly string[]): Drone {
  const next = [...new Set([...doc.counterpartIds, ...ids])].filter((id) => id !== doc.id);
  if (next.length === doc.counterpartIds.length) return doc;
  return { ...doc, counterpartIds: next };
}

/**
 * Reapply one side of a variant link after a conflict. The other side is re-read from the
 * repository, so a concurrent enrichment of either entry is not replaced by a stale copy.
 */
function linkVariantReplay(
  fresh: Drone,
  parentId: string,
  childId: string,
  drones: { get: (id: string) => Drone | undefined },
): Drone {
  if (fresh.id === parentId) {
    const child = drones.get(childId);
    return child ? linkVariant(fresh, child)[0] : fresh;
  }
  const parent = drones.get(parentId);
  return parent ? linkVariant(parent, fresh)[1] : fresh;
}

/** What a post says of a relation it states: `citation`, without the time. */
type Said = Omit<Parameters<typeof citation>[0], "at">;

/** File `child` under `parent`, with the post that says so on the child where the link is stored. */
export function fileVariant(
  drones: PipelineDeps["drones"],
  parent: Drone,
  child: Drone,
  said: Said,
): void {
  const cited = citation({ ...said, at: new Date().toISOString() });
  const byId = new Map(drones.list().map((d) => [d.id, d]));
  const cite = (doc: Drone) =>
    cited && doc.id === child.id
      ? withRelationCitations(
          doc,
          [{ ...cited, targetSystemId: parent.id, kind: "variant_of" }],
          (id) => canonicalId(id, byId),
        )
      : doc;
  for (const linked of linkVariant(parent, child, catalogueOf(drones)))
    drones.upsert(cite(linked), (fresh) =>
      cite(linkVariantReplay(fresh, parent.id, child.id, drones)),
    );
}

/**
 * Link `target` with the other systems a post names, from both sides, and return it as stored. No
 * model states this relation: the pipeline makes it of any two systems one post names, so its quote
 * is the post's sentence that names both, when there is one.
 */
export function fileCounterparts(
  drones: PipelineDeps["drones"],
  target: Drone,
  ids: readonly string[],
  post: { text: string; sourceId?: string | undefined; source?: string | undefined },
): Drone {
  const at = new Date().toISOString();
  const cited = ids.flatMap((id) => {
    const other = drones.get(id);
    const said =
      other && citation({ ...post, quote: passageNamingBoth(post.text, target, other), at });
    return said ? [{ ...said, targetSystemId: id, kind: "counterpart_to" as const }] : [];
  });
  const cite = (doc: Drone) => (doc.id === target.id ? withRelationCitations(doc, cited) : doc);
  // The stored documents, not the view: each changed entry is written back as it is.
  const linked = linkCounterparts(target, [...ids], drones.list());
  const own = cite(linked.find((x) => x.id === target.id) ?? target);
  for (const doc of [
    ...(own === target ? [] : [own]),
    ...linked.filter((x) => x.id !== target.id),
  ]) {
    const gained = doc.id === target.id ? ids : [target.id];
    drones.upsert(doc, (fresh) =>
      cite(
        withCounterparts(
          fresh,
          gained.filter((id) => id !== fresh.id && drones.get(id)),
        ),
      ),
    );
  }
  return own;
}

export function stemAndNumber(name: string): { stem: string; number: string } {
  const key = phoneticText(name).replace(/\s+/g, "");
  const match = key.match(/^(.*?)(\d+)$/);
  if (!match) return { stem: key.replace(/[aeiou]+$/, ""), number: "" };
  const [, stem, number] = match as [string, string, string];
  return { stem: stem.replace(/[aeiou]+$/, ""), number };
}

export function phoneticNameMatches(left: string, right: string): boolean {
  const a = stemAndNumber(left);
  const b = stemAndNumber(right);
  if (a.number !== b.number) return false;
  if (!a.number && !b.number) return a.stem === b.stem;
  return a.stem === b.stem;
}

export function findExistingSystemByIdentity(
  extraction: Extraction,
  catalog: Drone[],
): string | undefined {
  const candidate = extraction.name?.trim();
  if (!candidate) return undefined;
  const ids = new Set<string>();
  for (const drone of catalog) {
    for (const spelling of [drone.name, drone.cyrillic]) {
      if (spelling && phoneticNameMatches(candidate, spelling)) ids.add(drone.id);
    }
  }
  return ids.size === 1 ? [...ids][0] : undefined;
}
