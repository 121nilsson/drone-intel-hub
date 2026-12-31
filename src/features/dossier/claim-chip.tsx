import type { ReactNode } from "react";
import {
  fromImage,
  imageVouches,
  isSearchOnly,
  kindHolds,
  readerHolds,
  readerObjects,
} from "@/entities/drone/claim-review";
import { claimDayText } from "@/entities/drone/claim-day";
import type { ClaimVerification, SpecClaim } from "@/entities/drone/types";
import { KIND_SAID } from "@/entities/drone/unconfirmed-reason";
import { effectiveVerdict } from "@/entities/drone/verification-check";
import { heldPathOf, passPathLabel, passPathOf } from "@/entities/drone/verifier-paths";
import { ChipButton } from "@/shared/ui/primitives";
import { correctionMark, describeCorrection } from "@/shared/ui/correction";
import { ISSUE_LABEL } from "./provenance-labels";
import { SourceProfileTag } from "./source-profile-tag";

/**
 * The machine's own verdict, shown only when no human verdict is present: an analyst's word
 * outranks the check, and a verified claim needs no badge at all.
 */
function verificationMark(v: ClaimVerification | undefined, reviewed: boolean): ReactNode {
  if (!v || reviewed || v.state === "verified") return null;
  const heldPath = heldPathOf(v);
  if (heldPath && v.state === "uncertain") {
    // The identity check passed and kept its verdict; the path it passed by is held, so the claim
    // is unconfirmed until the second reader has read it. Any other reason is named too.
    const other = v.checks.find(
      (c) => c.applicable && c.kind !== "identity" && effectiveVerdict(c) !== "pass",
    );
    return (
      <span
        className="shrink-0 opacity-70"
        title={`Deterministic check: uncertain. The identity check passed by "${passPathLabel(heldPath)}", a path the verifier holds because constructed errors get through it too often on real posts. The claim waits for the second reader.${other?.detail ? ` Also: ${other.detail}` : ""}`}
      >
        {`? held · ${passPathLabel(heldPath)}`}
      </span>
    );
  }
  const reason =
    v.checks.find((c) => c.verdict === "fail")?.detail ??
    v.checks.find((c) => effectiveVerdict(c) === "uncertain" && c.applicable)?.detail;
  return (
    <span
      className={`shrink-0 ${v.state === "rejected" ? "text-destructive" : "opacity-70"}`}
      title={`Deterministic check: ${v.state}${reason ? ` — ${reason}` : ""}`}
    >
      {v.state === "rejected" ? "✕ check failed" : "? uncertain"}
    </span>
  );
}

/** Short chip naming a claim's source; tapping opens the provenance sheet. */
export function ClaimChip({
  claim,
  published,
  onOpen,
}: {
  claim: SpecClaim;
  /** When the claim's post was published, where the page has the post. */
  published?: string | undefined;
  onOpen: () => void;
}) {
  const day = claimDayText(claim, published);
  // An analyst's verdict outranks the others, so the chip shows only that one. An applied
  // correction outranks the check, which saw the uncorrected figure.
  const fix = claim.review ? undefined : claim.autoCorrection;
  const verdict = claim.review || fix?.applied ? undefined : claim.adjudication;
  const rejected = claim.review?.verdict === "rejected";
  // A verified claim shows no badge, but the tooltip says which path of the identity check passed it.
  const path =
    claim.verification?.state === "verified" ? passPathOf(claim.verification) : undefined;
  return (
    <ChipButton
      onClick={onOpen}
      dim={rejected}
      title={`Open provenance: ${claim.source}${path ? ` · verified: ${passPathLabel(path)}` : ""}`}
    >
      {/* min-w-0: a flex item's default min-width is its content size, so without this the
          source string refuses to shrink and the ellipsis never appears. */}
      <span className="min-w-0 truncate">{claim.source}</span>
      {day && <span className="shrink-0 opacity-70">· {day}</span>}
      {verdict && (
        <span
          className={`shrink-0 ${verdict.verdict === "outlier" ? "text-destructive" : "text-primary"}`}
          title={
            verdict.verdict === "outlier"
              ? `Contradiction check: marked an outlier${verdict.reason ? ` — ${verdict.reason}` : ""}`
              : "Contradiction check: marked best-supported"
          }
        >
          {verdict.verdict === "outlier" ? "⚠ outlier" : "✓ supported"}
        </span>
      )}
      {fix && (
        <span
          className={`shrink-0 ${fix.kind === "implausible" ? "text-destructive" : "text-primary"} ${fix.applied ? "" : "opacity-70"}`}
          title={describeCorrection(fix)}
        >
          {correctionMark(fix)}
        </span>
      )}
      {claim.review && (
        <span
          className={`shrink-0 ${rejected ? "text-destructive line-through" : "text-primary"}`}
          title={
            rejected
              ? `Rejected by an analyst — ${ISSUE_LABEL[claim.review.issue ?? "value"]}`
              : "Confirmed by an analyst"
          }
        >
          {rejected ? "✕ rejected" : "✓ confirmed"}
        </span>
      )}
      {readerHolds(claim) && (
        <span
          className="shrink-0 text-destructive"
          title={`The checks verified it, but the second reader says the report gives something else, so it is unconfirmed: "${claim.entailment?.span ?? ""}"`}
        >
          ⚠ held by the second reader
        </span>
      )}
      {kindHolds(claim) && (
        <span
          className="shrink-0 text-destructive"
          title={`A reader found that ${KIND_SAID[claim.figureKind!.kind]}, so it is unconfirmed: "${claim.figureKind!.span ?? ""}"`}
        >
          ⚠ {claim.figureKind!.kind === "event" ? "one occasion" : "a plan"}
        </span>
      )}
      {readerObjects(claim) && (
        <span
          className="shrink-0 text-destructive"
          title={`Contradicted by the second reader, not counted: "${claim.entailment?.span ?? ""}"`}
        >
          ⚠ contradicted by the second reader
        </span>
      )}
      {verificationMark(claim.verification, Boolean(claim.review))}
      {claim.restored && (
        <span
          className="shrink-0 opacity-70"
          title={`A re-reading of this post did not mention this figure and it was dropped. The post still states it and today's checks verified it, so the catalogue repair put it back on ${claim.restored.at.slice(0, 10)}.`}
        >
          put back
        </span>
      )}
      {isSearchOnly(claim) && !claim.review && (
        <span
          className="shrink-0 opacity-70"
          title="The system searched the web for this figure and found it on a site it does not follow. It stays unconfirmed until an outlet the system follows states the same figure."
        >
          found by our own search
        </span>
      )}
      {fromImage(claim) && (
        <span
          className="shrink-0 opacity-70"
          title={
            imageVouches(claim)
              ? "A model read this figure in an image attached to the post. It is confirmed by the image reader's vote."
              : "A model read this figure in an image attached to the post. It counts as unconfirmed until the image reader has earned a vote on its controls."
          }
        >
          {imageVouches(claim)
            ? "read in an image · confirmed by the image reader"
            : "read in an image"}
        </span>
      )}
      <SourceProfileTag claim={claim} />
    </ChipButton>
  );
}
