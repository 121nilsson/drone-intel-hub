import type { RawDispatch } from "@/entities/dispatch/types";
import {
  figuresOf,
  sharesFigure,
  stillStands,
  withClaims,
  type Reread,
} from "@/entities/drone/reread-keep";
import { canonicalId, retiredInForce } from "@/entities/drone/identity-group";
import { attributeSemantic, mergeSpecs } from "@/entities/drone/spec-engine";
import type { Candidate, Drone, SpecClaim } from "@/entities/drone/types";
import type { TaxonomyTerm } from "@/entities/normalization/taxonomy";
import type { CandidateRepository, DroneRepository } from "@/shared/contracts/repository";
import { catalogueOf, storedEntry, storedGroup } from "@/shared/infra/catalog-view";
import { provenanceOf } from "./pipeline-actions";
import { applyNormalization } from "./pipeline-internal";

/**
 * Puts back what re-reads took away. A re-read replaces everything the post put into the catalogue,
 * also the figures the new reading merely does not mention. The candidates that created an entry
 * outlive the re-read, so their figures can be judged again (`stillStands`), whenever the re-read
 * was. A second run finds nothing: an attribute the entry holds from the post is left alone, a
 * rejected claim included.
 */

/** A figure the repair put back, as its ledger event names it: enough to find and reject it. */
export interface RestoredFigure {
  droneId: string;
  name: string;
  specKey: string;
  claimId: string;
  value: string;
  source: string;
}

type Repos = {
  drones: Pick<DroneRepository, "list" | "get" | "upsert">;
  candidates: Pick<CandidateRepository, "list">;
};

const postSource = (d: Pick<RawDispatch, "sourceName" | "url">) => `${d.sourceName} · ${d.url}`;

/** What a filed reading states that can come back: measurements, as claims on an empty copy. */
function readingOf(c: Candidate, entry: Drone, sourceId: string, terms?: readonly TaxonomyTerm[]) {
  const { extraction } = applyNormalization(c.extraction, terms);
  const read = mergeSpecs(
    { ...entry, specs: [] },
    extraction.specs.filter((s) => s.normalized),
    c.source,
    { ...provenanceOf(c), sourceId, extractionConfidence: extraction.confidence },
  );
  // The claim was read when the candidate was, not now.
  return read.specs.map((s) => ({
    ...s,
    claims: s.claims.map((k) => ({ ...k, date: c.createdAt })),
  }));
}

/**
 * The filed readings whose post states a measurement the entry holds nothing for from that post. A
 * merge an analyst made is left out: a mention is stored as one too, and put no figure anywhere.
 */
export function readingsWithLostFigures({ drones, candidates }: Repos): Candidate[] {
  const byId = new Map(drones.list().map((d) => [d.id, d]));
  const held = new Set<string>();
  for (const d of byId.values()) {
    const own = canonicalId(d.id, byId);
    for (const s of d.specs)
      for (const k of s.claims)
        for (const post of [k.source, k.sourceId])
          if (post) held.add(`${own}|${attributeSemantic(s)}|${post}`);
  }
  return candidates.list().filter((c) => {
    if (!c.resolvedInto || !(c.status === "promoted" || c.status === "merged")) return false;
    if (c.status === "merged" && c.resolvedBy === "analyst") return false;
    const own = canonicalId(c.resolvedInto, byId);
    return c.extraction.specs.some((s) => {
      const at = `${own}|${attributeSemantic(s)}|`;
      return (
        !!s.normalized && !held.has(at + c.source) && !(c.dispatchId && held.has(at + c.dispatchId))
      );
    });
  });
}

export function restoreLostFigures(
  repos: Repos,
  posts: readonly RawDispatch[],
  opts: {
    /** False: the same answer, nothing written. */
    apply: boolean;
    /** Whether this run may change the entry; asked only when there is something to put back. */
    take: (droneId: string) => boolean;
    held?: ReadonlySet<string> | undefined;
    terms?: readonly TaxonomyTerm[];
    at?: string;
  },
): RestoredFigure[] {
  if (!posts.length) return [];
  const { drones, candidates } = repos;
  const at = opts.at ?? new Date().toISOString();
  const byId = new Map(posts.map((p) => [p.id, p]));
  const bySource = new Map<string, RawDispatch | null>();
  // A source string two posts share does not say which of them was read.
  for (const p of posts) bySource.set(postSource(p), bySource.has(postSource(p)) ? null : p);
  const all = new Map(candidates.list().map((c) => [c.id, c]));
  const catalog = catalogueOf(drones);
  const stored = new Map(drones.list().map((d) => [d.id, d]));
  const canonical = (id: string) => canonicalId(id, stored);
  const out: RestoredFigure[] = [];
  for (const c of readingsWithLostFigures(repos)) {
    const post = c.dispatchId ? byId.get(c.dispatchId) : bySource.get(c.source);
    // The post's current reading lost nothing to a re-read, and an emptied post cannot be read.
    if (post?.status !== "processed" || !post.text.trim()) continue;
    if (!post.candidateIds?.length || post.candidateIds.includes(c.id)) continue;
    const entry = storedEntry(drones, c.resolvedInto!);
    if (!entry || retiredInForce(entry)) continue;
    const now: Reread = {
      reading: post.candidateIds.flatMap((id) => all.get(id) ?? []),
      text: post.text,
      catalog,
      canonical,
      held: opts.held,
      at,
    };
    const mine = (k: SpecClaim) => k.sourceId === post.id || k.source === postSource(post);
    const read = readingOf(c, entry, post.id, opts.terms);
    const ids = new Set(read.flatMap((s) => s.claims.map((k) => k.id)));
    const apply = (fresh: Drone): Drone => {
      // What a merged-away entry of the group still holds from the post is not lost.
      const group = [fresh, ...storedGroup(drones, fresh.id).filter((d) => d.id !== fresh.id)];
      const has = new Set(
        group.flatMap((d) => d.specs.filter((s) => s.claims.some(mine)).map(attributeSemantic)),
      );
      let next = fresh;
      for (const spec of read) {
        if (has.has(attributeSemantic(spec))) continue;
        const back: SpecClaim[] = [];
        for (const claim of spec.claims) {
          if (back.some((k) => sharesFigure(figuresOf(k), figuresOf(claim)))) continue;
          const verification = stillStands(fresh, spec, claim, now);
          if (verification)
            back.push({ ...claim, verification, restored: { at, candidateId: c.id } });
        }
        next = withClaims(next, spec, back);
      }
      return next === fresh ? fresh : { ...next, updatedAt: at };
    };
    const next = apply(entry);
    if (next === entry || !opts.take(entry.id)) continue;
    if (opts.apply) drones.upsert(next, apply);
    for (const s of next.specs)
      for (const k of s.claims)
        if (k.id && ids.has(k.id))
          out.push({
            droneId: entry.id,
            name: entry.name,
            specKey: s.key,
            claimId: k.id,
            value: k.raw ?? String(k.value),
            source: k.source,
          });
  }
  return out;
}
