import { attributedOrigins } from "@/entities/dispatch/attribution";
import { isSuspectPost } from "@/entities/dispatch/injection-scan";
import { imageTextOf, postText } from "@/entities/dispatch/post-text";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Candidate } from "@/entities/drone/types";
import { evidencePhotos, MAX_MEDIA_PER_POST } from "@/entities/media/types";
import type { DispatchRepository } from "@/shared/contracts/repository";
import type { AnalysisContext, PipelineResult } from "@/shared/infra/ingest/pipeline-types";

/** What a stored post hands the pipeline: the text to read, where it is from, and what goes with it. */
export interface PostAnalysis {
  text: string;
  source: string;
  context: AnalysisContext;
}

/**
 * The one place a stored post is turned into the pipeline's input, for the queue and for a reading an
 * analyst asks for. A reading without it does not know which post it reads: a report an analyst took
 * off an entry was filed there again, and the image text, the date, the photos and the injection flag
 * were lost (the Queue page's "Deep analyze", until 2027-01-02).
 */
export function analysisOf(d: RawDispatch, suspect: boolean): PostAnalysis {
  const images = imageTextOf(d);
  const origins = attributedOrigins(d.text, d.sourceName);
  const photos = evidencePhotos(d.media).slice(0, MAX_MEDIA_PER_POST);
  const hash = d.provenance?.hash;
  return {
    text: postText(d),
    source: `${d.sourceName} · ${d.url}`,
    context: {
      dispatchId: d.id,
      url: d.url,
      ...(d.publishedAt ? { publishedAt: d.publishedAt } : {}),
      ...(d.contentHash ? { contentHash: d.contentHash } : {}),
      // The candidate and the verifier keep the post's own words apart from the image text.
      ...(images ? { ownText: d.text, imageText: images } : {}),
      // The outlets it attributes its content to and its photos: independence reads both.
      ...(origins.length ? { origins } : {}),
      ...(photos.length ? { photos } : {}),
      ...(suspect ? { injectionSuspect: true } : {}),
      ...(d.contentHash !== undefined && hash !== undefined
        ? {
            hashProvenance: {
              copiedFrom: "dispatch.contentHash" as const,
              algorithmId: hash.algorithmId,
              implementationVersion: hash.implementationVersion,
              evidence: hash.evidence,
            },
          }
        : {}),
    },
  };
}

/**
 * What a candidate is read again from: its stored post, or, when there is none or its text has been
 * let go, what the candidate kept of it. `post` is set only when the post itself was read.
 */
export async function analysisOfCandidate(
  c: Candidate,
  dispatches: DispatchRepository,
): Promise<PostAnalysis & { post?: RawDispatch }> {
  if (c.dispatchId) {
    await dispatches.preload?.([c.dispatchId]);
    const post = dispatches.list().find((d) => d.id === c.dispatchId);
    if (post && postText(post).trim()) return { ...analysisOf(post, isSuspectPost(post)), post };
  }
  return {
    text: [c.raw, c.imageText].filter((t) => t?.trim()).join("\n\n"),
    source: c.source,
    context: {
      ...(c.dispatchId ? { dispatchId: c.dispatchId } : {}),
      ...(c.publishedAt ? { publishedAt: c.publishedAt } : {}),
      ...(c.contentHash ? { contentHash: c.contentHash } : {}),
      ...(c.imageText ? { ownText: c.raw, imageText: c.imageText } : {}),
      ...(c.origins?.length ? { origins: c.origins } : {}),
      ...(c.photos?.length ? { photos: c.photos } : {}),
      ...(c.injectionSuspect ? { injectionSuspect: true } : {}),
      ...(c.hashProvenance ? { hashProvenance: c.hashProvenance } : {}),
    },
  };
}

/**
 * The links of a post one of whose candidates was read again: the new ones stand in the old one's
 * place. A candidate its post does not name is taken for one an earlier reading left behind.
 */
export function relinked(
  post: RawDispatch,
  replaced: string,
  r: PipelineResult,
): Pick<RawDispatch, "candidateIds" | "droneIds"> {
  const now = [r.candidate, ...(r.relatedCandidates ?? [])].map((c) => c.id);
  const filed = r.droneIds ?? ("droneId" in r ? [r.droneId] : []);
  return {
    candidateIds: [...(post.candidateIds ?? []).filter((id) => id !== replaced), ...now],
    droneIds: [...new Set([...(post.droneIds ?? []), ...filed])],
  };
}
