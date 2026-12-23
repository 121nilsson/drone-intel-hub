import { pct } from "@/shared/ui/format";
import { useMemo } from "react";
import { claimKey, specIdentity } from "@/entities/drone/claim-review";
import { summarizeCorrectionDecisions } from "@/entities/drone/correction-decisions";
import type { Drone } from "@/entities/drone/types";
import { correctionTrust } from "@/shared/infra/ingest/auto-correct";
import { DISTRUST_AGREEMENT, DISTRUST_MIN_REVIEWS } from "@/shared/infra/ingest/earned-trust";
import { useDispatches, useServices } from "@/shared/infra/use-services";
import { correctionMark, describeCorrection } from "@/shared/ui/correction";
import { CorrectionActions } from "@/shared/ui/correction-actions";
import { SystemChip } from "@/shared/ui/links";
import { ReviewSource } from "@/shared/ui/review-source";
import { Card, ListRow, Panel, Tag } from "@/shared/ui/primitives";

/** Rows shown at once; the rest come up as these are answered. */
const QUEUE_SIZE = 25;

const KIND_LABEL: Record<string, string> = {
  "unit:consensus": "Unit slip against the other sources",
  "unit:bounds": "Unit slip against physical bounds",
  "implausible:bounds": "Implausible figure",
};

/**
 * The corrector's findings nobody has answered yet, and whether each kind is applied. Every kind
 * is applied on its own; an answer here is optional, and outranks the corrector on that claim. A
 * kind analysts keep disagreeing with is stopped (earned-trust.ts `distrusted`).
 */
export function CorrectionQueue({ drones }: { drones: readonly Drone[] }) {
  const svc = useServices();
  const dispatches = useDispatches();
  const trust = useMemo(() => correctionTrust(drones), [drones]);
  const summary = useMemo(() => summarizeCorrectionDecisions(drones), [drones]);
  const pending = useMemo(
    () =>
      drones.flatMap((d) =>
        d.specs.flatMap((s) =>
          s.claims.flatMap((c) =>
            c.autoCorrection && !c.review ? [{ drone: d, spec: s, claim: c }] : [],
          ),
        ),
      ),
    [drones],
  );
  const kinds = Object.keys(KIND_LABEL);
  /** The post a claim was read from, so a reviewer can judge the figure in its own sentence. */
  const posts = useMemo(() => {
    const byId = new Map<string, (typeof dispatches)[number]>();
    for (const d of dispatches) {
      byId.set(d.id, d);
      byId.set(d.externalId, d);
    }
    return byId;
  }, [dispatches]);
  return (
    <Panel title={`Auto-corrections · ${pending.length} you have not answered`}>
      <p className="text-xs text-muted-foreground">
        The corrector finds unit slips and impossible figures without a model.{" "}
        <strong>If you do nothing</strong>, a correction stays applied and is taken back by itself
        when it stops holding. An answer outranks it on that claim, and a kind stops being applied
        once fewer than {pct(DISTRUST_AGREEMENT)} of at least {DISTRUST_MIN_REVIEWS} answers agree
        with it.
      </p>
      <ul className="mt-3 divide-y divide-border border-y border-border">
        {kinds.map((k) => {
          const t = trust.get(k);
          const n = (t?.agreed ?? 0) + (t?.disagreed ?? 0);
          return (
            <ListRow
              key={k}
              title={KIND_LABEL[k]}
              subtitle={`${n} answered · ${n ? pct((t?.agreed ?? 0) / n) : "—"} agreed`}
              meta={
                <Tag tone={t?.state === "distrusted" ? "danger" : "success"} mono>
                  {t?.state === "distrusted" ? "stopped" : "applied"}
                </Tag>
              }
            />
          );
        })}
      </ul>
      <div className="mt-3 space-y-1 text-xs text-muted-foreground">
        <p>
          <strong>Current explicit decisions</strong>
        </p>
        <p>
          Flag agreed {summary.flagAgreed} of {summary.decisions}. Exact proposal accepted{" "}
          {summary.accepted} of {summary.proposalsJudged} decisions with a proposed value.
          Replacement matched {summary.exactMatches} of {summary.comparable} comparable
          replacements.
        </p>
        <p>
          {summary.alternatives} entered replacements · {summary.rejectedWithoutReplacement}{" "}
          rejected without replacement · {summary.unknownComparison} comparisons unavailable ·{" "}
          {summary.sourceChecked} of {summary.accepted + summary.alternatives} replacements marked
          source-checked by the analyst.
        </p>
        <p>
          Excluded {summary.legacy} reviews without an explicit decision, {summary.stale} stale
          decisions, {summary.missing} missing replacement links, and {summary.ambiguous} ambiguous
          links or placements.
        </p>
      </div>
      {pending.length > 0 && (
        <div className="mt-3 space-y-2">
          {pending.slice(0, QUEUE_SIZE).map(({ drone, spec, claim }) => {
            const fix = claim.autoCorrection!;
            const placement = specIdentity(spec);
            const post = claim.sourceId ? posts.get(claim.sourceId) : undefined;
            return (
              <Card
                key={`${drone.id}|${spec.key}|${claimKey(claim)}`}
                className="p-3 space-y-2 text-xs"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <SystemChip id={drone.id} name={drone.name} />
                  <span className="font-mono">
                    {spec.label}: {claim.raw ?? String(claim.value)}
                  </span>
                  <span className="font-mono text-primary">{correctionMark(fix)}</span>
                </div>
                <ReviewSource
                  source={claim.source}
                  href={post?.url}
                  text={post?.text || claim.evidence || claim.raw}
                  textClassName="italic"
                />
                <p className="break-words text-muted-foreground">{describeCorrection(fix)}</p>
                <CorrectionActions
                  droneId={drone.id}
                  placement={placement}
                  claim={claim}
                  onDecide={(response) =>
                    svc.catalog.reviewCorrection(drone.id, spec.key, claim, response, placement)
                  }
                />
              </Card>
            );
          })}
        </div>
      )}
    </Panel>
  );
}
