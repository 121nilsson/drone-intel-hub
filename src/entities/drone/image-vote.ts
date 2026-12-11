/**
 * When the image reader's word counts. A figure only a picture of the post carries is filed
 * uncertain (verification `image_text`); the model that read the picture earns a vote per script
 * (Latin, Cyrillic) on drawn control cards (entities/media/reader-controls.ts), and with it such a
 * claim is confirmed (`imageVouches` in claim-review.ts). Pure; the server stamps the result.
 *
 * Like the second reader's vote this is re-stamped every run: a standing lost, a changed model,
 * a claim that no longer rests on an image, or the switch off takes the vote back. An analyst's
 * own verdict is never stamped over, and outranks the vote in `claimGrade`.
 */
import {
  scriptOf,
  type ControlScript,
  type ReaderStanding,
} from "@/entities/media/reader-controls";
import { suspectVoice } from "@/entities/dispatch/injection-scan";
import { imageReaderKey } from "@/entities/dispatch/post-text";
import { fromImage } from "./claim-review";
import type { Drone, SpecClaim } from "./types";

export type ImageStandings = Readonly<Record<ControlScript, ReaderStanding>>;

export interface ImageVoteChange {
  specKey: string;
  claimId: string;
  to: "applied" | "unapplied";
  script: ControlScript;
  /** What the vote rested on (applied) or what it rested on before it was taken back. */
  standing?: ReaderStanding;
  provider?: string;
  model?: string;
}

/** The reader whose transcription carries the claim's quote, as the verifier recorded it. */
const readBy = (c: SpecClaim): string | undefined =>
  c.verification?.checks.find((k) => k.kind === "image_text" && k.applicable)?.reader;

/** The script of the text the claim was read from: its quote, else its raw reading. */
const claimScript = (c: SpecClaim): ControlScript =>
  scriptOf(c.evidence ?? c.raw ?? String(c.value));

export function stampImageVotes(
  drone: Drone,
  standings: ImageStandings | null,
  reader: { provider: string; model: string } | null,
  at: string,
): { drone: Drone; changes: ImageVoteChange[] } {
  const changes: ImageVoteChange[] = [];
  let changed = false;
  const specs = drone.specs.map((spec) => {
    let specChanged = false;
    const claims = spec.claims.map((c) => {
      const had = c.imageVote;
      if (!had && !fromImage(c)) return c;
      const script = had?.script ?? claimScript(c);
      const standing = standings?.[claimScript(c)];
      // The standing is this reader's: text another model read, or one whose reader is not known,
      // is not covered by it. A post flagged for instruction text is no witness for a vote either.
      const eligible =
        !!standings &&
        !!reader &&
        fromImage(c) &&
        !c.review &&
        !!standing?.earned &&
        readBy(c) === imageReaderKey(reader.provider, reader.model) &&
        !suspectVoice(c);
      if (eligible && had) {
        // Same reader and same script: untouched, no churn and no event.
        if (
          had.provider === reader.provider &&
          had.model === reader.model &&
          had.script === claimScript(c)
        )
          return c;
      }
      if (!eligible && !had) return c;
      specChanged = true;
      const { imageVote: _was, ...rest } = c;
      if (eligible) {
        const next: SpecClaim = {
          ...rest,
          imageVote: { script: claimScript(c), provider: reader.provider, model: reader.model, at },
        };
        if (c.id)
          changes.push({
            specKey: spec.key,
            claimId: c.id,
            to: "applied",
            script: claimScript(c),
            ...(standing ? { standing } : {}),
            provider: reader.provider,
            model: reader.model,
          });
        return next;
      }
      if (c.id)
        changes.push({
          specKey: spec.key,
          claimId: c.id,
          to: "unapplied",
          script,
          provider: had!.provider,
          model: had!.model,
        });
      return rest;
    });
    if (!specChanged) return spec;
    changed = true;
    return { ...spec, claims };
  });
  return { drone: changed ? { ...drone, specs } : drone, changes };
}
