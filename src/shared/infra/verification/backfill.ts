import { ANALYST_SOURCE } from "@/entities/drone/claim-review";
import type { ClaimVerification, Drone, SpecClaim } from "@/entities/drone/types";
import { attributedOrigins } from "@/entities/dispatch/attribution";
import { imageTextOf } from "@/entities/dispatch/post-text";
import type { RawDispatch } from "@/entities/dispatch/types";
import { evidencePhotos, MAX_MEDIA_PER_POST } from "@/entities/media/types";
import type { ClaimTextResolver } from "@/entities/drone/verification";
import { VERIFIER_VERSION, verifyDrone } from "@/entities/drone/verification";
import type { DispatchRepository, DroneRepository } from "@/shared/contracts/repository";
import { catalogueOf } from "@/shared/infra/catalog-view";
import { yieldToEventLoop } from "@/shared/infra/event-loop";

/**
 * Bring stored verification up to the current verifier version.
 *
 * A claim is only re-checked when it has no verdict or the verdict was written by an older
 * verifier, so:
 * - a claim whose source post has scrolled out of the (bounded) archive is never downgraded by a
 *   later attach that can no longer find its text;
 * - repeated attaches are idempotent and rewrite nothing;
 * - bumping `VERIFIER_VERSION` re-runs the catalogue.
 *
 * With `rejudge` a current claim is judged again too, where its post can be found. A verdict says
 * which system a figure is about as the catalogue stood that day: a system added, renamed or merged
 * since can be the one the post named ("Osa-AKM" filed under Osa before it had an entry of its own).
 *
 * The one thing it does to a claim that is already current is the held set (verification-held.ts):
 * given, it puts the marker of a held pass path on a claim and takes it off one that is not on a
 * held path any more, in the same pass, so a claim is written once. Not given (the browser, which
 * has no ledger), a claim that is current is left alone and the markers it carries stay.
 */

/** Resolve a claim's own source text from the dispatch archive, by the id stored on the claim. */
export function dispatchTextResolver(dispatches: readonly RawDispatch[]): ClaimTextResolver {
  const byId = new Map(dispatches.map((d) => [d.id, d]));
  // An emptied post (irrelevant, or a duplicate stub) has no text to check against: undefined.
  return (claim) => (claim.sourceId ? byId.get(claim.sourceId)?.text || undefined : undefined);
}

/**
 * What a model read in a claim's own post images, apart from its text: the verifier reads it only
 * when the post's own words do not carry the quote, and marks the claim `image_text`.
 */
export function dispatchImageTextResolver(dispatches: readonly RawDispatch[]): ClaimTextResolver {
  const byId = new Map(dispatches.map((d) => [d.id, d]));
  return (claim) =>
    claim.sourceId ? imageTextOf(byId.get(claim.sourceId) ?? {}) || undefined : undefined;
}

/** The content hash of a claim's own post, from the post id stored on the claim. */
export function dispatchHashResolver(
  dispatches: readonly RawDispatch[],
): (claim: SpecClaim) => string | undefined {
  const byId = new Map(
    dispatches.flatMap((d) => (d.contentHash ? [[d.id, d.contentHash] as const] : [])),
  );
  return (claim) => (claim.sourceId ? byId.get(claim.sourceId) : undefined);
}

/**
 * Give each claim its post's content hash, where the claim has none yet. Only `lineage.contentHash`
 * is written: the rest of `lineage` is left as it is. Run before verification, so the source count
 * of a claim sees the hashes of its peers as well as its own.
 */
export function stampContentHashes(
  drone: Drone,
  hashFor: (claim: SpecClaim) => string | undefined,
): Drone {
  let changed = false;
  const specs = drone.specs.map((spec) => {
    let specChanged = false;
    const claims = spec.claims.map((claim) => {
      if (claim.lineage?.contentHash) return claim;
      const contentHash = hashFor(claim);
      if (!contentHash) return claim;
      specChanged = changed = true;
      return { ...claim, lineage: { ...claim.lineage, contentHash } };
    });
    return specChanged ? { ...spec, claims } : spec;
  });
  return changed ? { ...drone, specs } : drone;
}

/** The outlets a claim's own post attributes its content to, read from the post's text. */
export function dispatchOriginsResolver(
  dispatches: readonly RawDispatch[],
): (claim: SpecClaim) => string[] | undefined {
  const byId = new Map(dispatches.map((d) => [d.id, d]));
  return (claim) => {
    const d = claim.sourceId ? byId.get(claim.sourceId) : undefined;
    if (!d?.text) return undefined;
    const origins = attributedOrigins(d.text, d.sourceName);
    return origins.length ? origins : undefined;
  };
}

/**
 * Give each claim the origins its post attributes, where the claim has none yet: independence
 * reads them (verification-sources.ts). Only `lineage.origins` is written, and only where the
 * post names one, so an entry with nothing to add is returned as it is. Like the content hash, it
 * reaches the claims this run is already re-reading and whose post it loaded, not the whole archive.
 */
export function stampOrigins(
  drone: Drone,
  originsFor: (claim: SpecClaim) => string[] | undefined,
): Drone {
  let changed = false;
  const specs = drone.specs.map((spec) => {
    let specChanged = false;
    const claims = spec.claims.map((claim) => {
      if (claim.lineage?.origins) return claim;
      const origins = originsFor(claim);
      if (!origins) return claim;
      specChanged = changed = true;
      return { ...claim, lineage: { ...claim.lineage, origins } };
    });
    return specChanged ? { ...spec, claims } : spec;
  });
  return changed ? { ...drone, specs } : drone;
}

/** The evidence photos of a claim's own post, from the post id stored on the claim. */
export function dispatchPhotosResolver(
  dispatches: readonly RawDispatch[],
): (claim: SpecClaim) => string[] | undefined {
  const byId = new Map(dispatches.map((d) => [d.id, d]));
  return (claim) => {
    const photos = evidencePhotos(claim.sourceId ? byId.get(claim.sourceId)?.media : undefined);
    return photos.length ? photos.slice(0, MAX_MEDIA_PER_POST) : undefined;
  };
}

/**
 * Give each claim the photos its post carries, where the claim has none yet: a post's images are
 * fetched after it is analysed, so most claims are written before their photos are known. Only
 * `lineage.photos` is written, and only where the post has an evidence image.
 */
export function stampPhotos(
  drone: Drone,
  photosFor: (claim: SpecClaim) => string[] | undefined,
): Drone {
  let changed = false;
  const specs = drone.specs.map((spec) => {
    let specChanged = false;
    const claims = spec.claims.map((claim) => {
      if (claim.lineage?.photos) return claim;
      const photos = photosFor(claim);
      if (!photos) return claim;
      specChanged = changed = true;
      return { ...claim, lineage: { ...claim.lineage, photos } };
    });
    return specChanged ? { ...spec, claims } : spec;
  });
  return changed ? { ...drone, specs } : drone;
}

/** The source string ingestion writes on a claim from an archived post (see auto-ingest). */
const postSource = (d: RawDispatch) => `${d.sourceName} · ${d.url}`;

/**
 * Find the archived post of a claim that was written without its id. Claims merged or promoted
 * from the intake queue used to lose the post id on the way, though their source string is the
 * post's own outlet and URL. Only a source that names exactly one post with text is linked; an
 * ambiguous one stays unlinked rather than checked against the wrong article.
 */
export function sourcePostLinker(
  dispatches: readonly RawDispatch[],
): (claim: SpecClaim) => string | undefined {
  const bySource = new Map<string, string | null>();
  for (const d of dispatches) {
    if (!d.text) continue;
    const key = postSource(d);
    bySource.set(key, bySource.has(key) ? null : d.id);
  }
  return (claim) => (claim.sourceId ? undefined : (bySource.get(claim.source) ?? undefined));
}

/** Stamp the post id on every claim the linker can place; the entry is returned as is otherwise. */
export function linkSourcePosts(
  drone: Drone,
  postFor: (claim: SpecClaim) => string | undefined,
): Drone {
  let changed = false;
  const specs = drone.specs.map((spec) => {
    let specChanged = false;
    const claims = spec.claims.map((claim) => {
      const sourceId = postFor(claim);
      if (!sourceId) return claim;
      specChanged = changed = true;
      return { ...claim, sourceId };
    });
    return specChanged ? { ...spec, claims } : spec;
  });
  return changed ? { ...drone, specs } : drone;
}

/** Not a figure the analyst entered: those carry no machine verdict. */
export const byMachine = (c: SpecClaim) =>
  c.source !== ANALYST_SOURCE && c.extractionEngine !== "analyst";

/** A claim the run should look at: never checked, or checked by an older verifier. */
export const needsVerification = (claim: SpecClaim) =>
  claim.verification?.verifierVersion !== VERIFIER_VERSION;

/** Whether a stored verdict was reached with the post in hand: its quote was looked up in it. */
const checkedAgainstPost = (claim: SpecClaim) =>
  claim.verification?.checks.some((c) => c.kind === "evidence_span" && c.verdict !== "uncertain");

/**
 * needsVerification, except that a claim whose verdict was reached against its post, and whose
 * post can no longer be found, keeps it: re-checking it without the text could only downgrade it
 * (evidence uncertain), so a verifier upgrade would read as a coverage drop it did not cause. That
 * covers a post pruned from the archive and a pasted text that was never archived, which ingest
 * verified against the paste. It stays on its older verifier version, visibly. A verdict that
 * never had the post loses nothing by being re-run, so it takes the current wording. With
 * `rejudge`, a claim that is current is judged again when its post is found.
 */
export const reverifiable =
  (textFor: ClaimTextResolver, imageFor?: ClaimTextResolver, rejudge = false) =>
  (claim: SpecClaim): boolean =>
    byMachine(claim) &&
    (needsVerification(claim)
      ? !checkedAgainstPost(claim) || !!textFor(claim) || !!imageFor?.(claim)
      : rejudge && (!!textFor(claim) || !!imageFor?.(claim)));

/**
 * A figure whose verdict came out differently though the verifier is the same: what it is judged
 * against changed, most often a name in the catalogue.
 */
export interface VerdictMove {
  droneId: string;
  droneName: string;
  specKey: string;
  claimId?: string;
  value: string;
  from: ClaimVerification["state"];
  to: ClaimVerification["state"];
  /** What the check that decides it says now. */
  detail?: string;
}

/** The verdicts of the current verifier that differ between two copies of an entry. */
export function verdictMoves(before: Drone, after: Drone): VerdictMove[] {
  return after.specs.flatMap((spec, i) =>
    spec.claims.flatMap((claim, j) => {
      const was = before.specs[i]?.claims[j]?.verification;
      const now = claim.verification;
      if (!was || !now || was.state === now.state || was.verifierVersion !== VERIFIER_VERSION)
        return [];
      const detail = now.checks.find(
        (c) => c.rule !== undefined && c.rule === now.decidedBy,
      )?.detail;
      return [
        {
          droneId: after.id,
          droneName: after.name,
          specKey: spec.key,
          ...(claim.id ? { claimId: claim.id } : {}),
          value: claim.raw ?? String(claim.value),
          from: was.state,
          to: now.state,
          ...(detail ? { detail } : {}),
        },
      ];
    }),
  );
}

export interface BackfillResult {
  /** The catalogue with verification applied, entries unchanged where nothing changed. */
  drones: Drone[];
  /** Entries whose stored copy differs and must be written back. */
  changed: Drone[];
  /** Claims the run attempted (not already at the current version). */
  checked: number;
  /** Claims whose source post is not in the archive (checked without it, or kept as they were). */
  missingText: number;
  /** Verdicts that came out differently under the same verifier. */
  moves: VerdictMove[];
  /** Such verdicts left as they were, over the cap. */
  over: number;
}

/** Judging current claims again: how many verdicts may change, and how many have in this run. */
export interface Rejudge {
  cap: number;
  used: number;
}

/**
 * Pure: verify every outdated claim of every entry against its own source text. `catalog` is the
 * set the identity check compares against; it defaults to the entries being verified. `postFor`
 * links claims written without a post id to their post first, so they are checked against it.
 * `hashFor` stamps each claim with its post's content hash before anything is verified.
 */
export function backfillDrones(
  drones: readonly Drone[],
  textFor: ClaimTextResolver,
  catalog: readonly Drone[] = drones,
  at = new Date().toISOString(),
  postFor: (claim: SpecClaim) => string | undefined = () => undefined,
  hashFor: (claim: SpecClaim) => string | undefined = () => undefined,
  originsFor: (claim: SpecClaim) => string[] | undefined = () => undefined,
  photosFor: (claim: SpecClaim) => string[] | undefined = () => undefined,
  imageFor?: ClaimTextResolver,
  held?: ReadonlySet<string>,
  rejudge?: Rejudge,
): BackfillResult {
  let over = 0;
  let checked = 0;
  let missingText = 0;
  const changed: Drone[] = [];
  const moves: VerdictMove[] = [];
  const shouldVerify = reverifiable(textFor, imageFor, !!rejudge);
  const next = drones.map((stored) => {
    const drone = stampPhotos(
      stampOrigins(stampContentHashes(linkSourcePosts(stored, postFor), hashFor), originsFor),
      photosFor,
    );
    for (const spec of drone.specs)
      for (const claim of spec.claims) {
        if (shouldVerify(claim)) checked++;
        if (!needsVerification(claim)) continue;
        if (claim.sourceId && !textFor(claim) && !imageFor?.(claim)) missingText++;
      }
    const verified = verifyDrone(drone, textFor, catalog, at, shouldVerify, imageFor, held);
    if (verified !== stored) {
      const mine = rejudge ? verdictMoves(stored, verified) : [];
      const used = (rejudge?.used ?? 0) + moves.length;
      // Whole entries: one with more than the cap on its own goes first some night, not never.
      if (rejudge && used > 0 && used + mine.length > rejudge.cap && mine.length) {
        over += mine.length;
        return stored;
      }
      changed.push(verified);
      moves.push(...mine);
    }
    return verified;
  });
  return { drones: next, changed, checked, missingText, moves, over };
}

/** Entries verified between yields to the event loop. */
const CHUNK = 5;

/**
 * The application entry point: run the backfill over live repositories and persist what changed.
 *
 * Each write carries a replay function, so a conflict with an analyst's concurrent edit reloads
 * the stored copy and applies verification to that instead of overwriting it.
 *
 * Chunked: a verifier upgrade re-checks every claim against the whole catalogue - seconds of work
 * on a real catalogue - and this runs in the browser at startup, so it yields between chunks and
 * writes each chunk as it goes instead of freezing the page until the end.
 */
export async function backfillCatalogue(deps: {
  drones: Pick<DroneRepository, "list" | "upsert">;
  dispatches: Pick<DispatchRepository, "list">;
  /** The held pass paths (verification-held.ts); absent where nothing can say which are held. */
  held?: ReadonlySet<string>;
  /** Judge current claims again too; at most this many verdicts change. */
  rejudgeCap?: number;
}): Promise<BackfillResult> {
  const posts = deps.dispatches.list();
  const textFor = dispatchTextResolver(posts);
  const imageFor = dispatchImageTextResolver(posts);
  const rejudge = deps.rejudgeCap !== undefined;
  const linker = sourcePostLinker(posts);
  // A current claim without a post id was judged against a text that was never archived (a paste):
  // the post its address leads to is another text, so a second look does not link it.
  const postFor = (c: SpecClaim) => (rejudge && !needsVerification(c) ? undefined : linker(c));
  const hashFor = dispatchHashResolver(posts);
  const originsFor = dispatchOriginsResolver(posts);
  const photosFor = dispatchPhotosResolver(posts);
  // Identity is judged against the catalogue as readers see it, so a merge group is one system.
  const catalog = catalogueOf(deps.drones);
  const replay = (fresh: Drone) =>
    verifyDrone(
      stampPhotos(
        stampOrigins(stampContentHashes(linkSourcePosts(fresh, postFor), hashFor), originsFor),
        photosFor,
      ),
      textFor,
      catalog,
      undefined,
      reverifiable(textFor, imageFor, rejudge),
      imageFor,
      deps.held,
    );
  const at = new Date().toISOString();
  const total: BackfillResult = {
    drones: [],
    changed: [],
    checked: 0,
    missingText: 0,
    moves: [],
    over: 0,
  };
  const ids = catalog.map((d) => d.id);
  for (let i = 0; i < ids.length; i += CHUNK) {
    if (i > 0) await yieldToEventLoop();
    // The live entries, not the snapshot: an edit made while this run yielded must be the copy
    // verification is applied to, or the write below would quietly put the old one back. The
    // snapshot stays the identity catalog, so its passage scans are reused across chunks.
    const live = new Map(deps.drones.list().map((d) => [d.id, d]));
    const chunk = ids.slice(i, i + CHUNK).flatMap((id) => {
      const d = live.get(id);
      return d ? [d] : [];
    });
    const part = backfillDrones(
      chunk,
      textFor,
      catalog,
      at,
      postFor,
      hashFor,
      originsFor,
      photosFor,
      imageFor,
      deps.held,
      deps.rejudgeCap === undefined
        ? undefined
        : { cap: deps.rejudgeCap, used: total.moves.length },
    );
    for (const drone of part.changed) deps.drones.upsert(drone, replay);
    total.drones.push(...part.drones);
    total.changed.push(...part.changed);
    total.checked += part.checked;
    total.missingText += part.missingText;
    total.moves.push(...part.moves);
    total.over += part.over;
  }
  if (deps.held) {
    // Merged-away entries are not in the catalogue the loop above walks, but their claims are
    // stored and counted (coverage, the dossier of a split), so the held set reaches them too: the
    // marker only, never a re-verification, which needs the catalogue entry they were merged into.
    const held = deps.held;
    const inCatalogue = new Set(ids);
    const apply = (d: Drone) => verifyDrone(d, textFor, catalog, at, () => false, imageFor, held);
    const donors = deps.drones.list().filter((d) => !inCatalogue.has(d.id));
    for (let i = 0; i < donors.length; i += CHUNK) {
      if (i > 0) await yieldToEventLoop();
      for (const stored of donors.slice(i, i + CHUNK)) {
        const marked = apply(stored);
        if (marked === stored) continue;
        deps.drones.upsert(marked, apply);
        total.changed.push(marked);
      }
    }
  }
  return total;
}
