import {
  kindHolds,
  readerHolds,
  readerObjects,
  readerVouches,
} from "@/entities/drone/claim-review";
import { KIND_SAID } from "@/entities/drone/unconfirmed-reason";
import type { ClaimVerification, SpecClaim } from "@/entities/drone/types";
import { heldPathOf, isPassPathRule, PASS_PATH_INFO } from "@/entities/drone/verifier-paths";
import { Tag, Eyebrow } from "@/shared/ui/primitives";
import { CHECK_LABEL, checkMark, checkTone } from "./provenance-labels";

/**
 * What the second reader said about a claim, shown beside the deterministic check. An objection
 * the reader's controls earned says so, with the passage it quoted: the claim is shown, not counted.
 * A hold on a verified claim says so too: the claim is unconfirmed.
 */
function ReaderLine({ claim }: { claim: SpecClaim }) {
  const e = claim.entailment;
  if (!e || e.verdict === "uncertain") return null;
  const objected = readerObjects(claim);
  const held = readerHolds(claim);
  return (
    <p
      className={`mt-2 text-xs ${objected || held ? "text-destructive" : "text-muted-foreground"}`}
    >
      {objected
        ? "Contradicted by the second reader; shown here, not counted"
        : held
          ? "Contradicted by the second reader, so the value is unconfirmed although the checks passed it"
          : `Second reader: ${e.verdict.replace("_", " ")}${readerVouches(claim) ? " (confirms the claim)" : ""}`}
      {e.span && <span className="text-muted-foreground"> — &ldquo;{e.span}&rdquo;</span>}
    </p>
  );
}

/** What a reader found the figure to be said of, when that is no property of the system. */
function KindLine({ claim }: { claim: SpecClaim }) {
  const k = claim.figureKind;
  const said = k && KIND_SAID[k.kind];
  if (!said) return null;
  const held = kindHolds(claim);
  return (
    <p className={`mt-2 text-xs ${held ? "text-destructive" : "text-muted-foreground"}`}>
      {`A reader found that ${said}${held ? ", so the value is unconfirmed" : k.releasedAt ? "; the hold was taken back" : ""}`}
      {k.span && <span className="text-muted-foreground"> — &ldquo;{k.span}&rdquo;</span>}
    </p>
  );
}

/**
 * What the machine checked on one claim and what it concluded. Read-only on purpose: the verifier
 * never edits a claim, and this offers no buttons - a correction is the analyst's job, below.
 */
export function VerificationPanel({
  verification,
  claim,
}: {
  verification: ClaimVerification | undefined;
  claim?: SpecClaim;
}) {
  if (!verification)
    return (
      <div className="border-t border-border pt-4">
        <Eyebrow>Deterministic check</Eyebrow>
        <p className="mt-1 text-xs text-muted-foreground">
          No machine check on this claim — an analyst entered it, or it predates the verifier.
        </p>
      </div>
    );
  return (
    <div className="border-t border-border pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <Eyebrow>Deterministic check</Eyebrow>
        <Tag
          tone={
            verification.state === "verified"
              ? "success"
              : verification.state === "rejected"
                ? "danger"
                : "muted"
          }
        >
          {verification.state}
        </Tag>
        {heldPathOf(verification) && (
          <Tag tone="warning" title="The pass path of the identity check is held">
            path held
          </Tag>
        )}
        <Tag>{Math.round(verification.coverage * 100)}% decided</Tag>
        {verification.independentSources > 1 && (
          <Tag>{verification.independentSources} outlets agree</Tag>
        )}
      </div>
      <ul className="mt-2 space-y-1">
        {verification.checks.map((c) => (
          <li key={c.id} className="flex gap-2 text-xs">
            <span className={`w-3 shrink-0 text-center font-mono ${checkTone(c)}`}>
              {checkMark(c)}
            </span>
            <span className="min-w-0">
              <span className="font-mono text-[11px] text-muted-foreground">
                {CHECK_LABEL[c.kind]}
              </span>
              {c.detail && <span className="text-muted-foreground"> — {c.detail}</span>}
              {!c.applicable && <span className="text-muted-foreground"> (not applicable)</span>}
              {c.applicable && c.kind === "identity" && c.rule && isPassPathRule(c.rule) && (
                <span className="mt-0.5 block text-muted-foreground">
                  Passed by: {PASS_PATH_INFO[c.rule].label}. {PASS_PATH_INFO[c.rule].meaning}
                </span>
              )}
              {c.held && c.verdict === "pass" && (
                <span className="mt-0.5 block text-foreground">
                  Held: this check itself passed, but constructed errors pass this path too often on
                  real posts, so the claim is unconfirmed and waits for the second reader.
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {claim && <ReaderLine claim={claim} />}
      {claim && <KindLine claim={claim} />}
      <p className="mt-1 font-mono text-[10px] text-muted-foreground">
        {verification.verifierVersion} · {verification.at.slice(0, 10)}
      </p>
    </div>
  );
}
