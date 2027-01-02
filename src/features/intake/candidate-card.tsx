import { useState } from "react";
import { useServices } from "@/shared/infra/use-services";
import { ConfidenceMeter } from "@/shared/ui/confidence";
import { Btn, ChipButton, Tag, Eyebrow } from "@/shared/ui/primitives";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { TranslateButton } from "@/shared/ui/translate-button";
import { analysisOfCandidate, relinked } from "@/shared/infra/ingest/analysis-context";
import { runTwoTier } from "@/shared/infra/ingest/pipeline";
import { extractedFigure } from "@/entities/drone/claim-reading";
import type { Candidate } from "@/entities/drone/types";
import type { QueueStanding } from "@/entities/drone/queue-standing";
import { ExternalSourceLink, SystemChip } from "@/shared/ui/links";
import { outletsText } from "@/shared/ui/event-labels";
import { splitSourceLabel } from "@/shared/ui/source-label";
import { ageInDays, ageText, namingQuote, type LikelySystem } from "./candidate-facts";
import { ExpandableText } from "@/shared/ui/expandable-text";
import { CandidateDecision } from "./candidate-decision";

/**
 * One candidate, opened: the system it likely is, the passage that names it, who reports it and
 * what the queue is waiting for. How it was read sits under Details. Everything an analyst can do by hand sits behind "Decide yourself", since
 * the analyst is the override and the queue is worked by rules.
 */
export function CandidateCard({
  c,
  system,
  outlets,
  standing,
  now,
}: {
  c: Candidate;
  system: LikelySystem;
  /** Outlets that report the same name or entry, this one included. */
  outlets: number;
  standing?: QueueStanding;
  now: number;
}) {
  const svc = useServices();
  const e = c.extraction;
  const systems = e.systems ?? [];
  const [target, setTarget] = useState(e.matchId ?? "");
  const [name, setName] = useState(e.name ?? systems.find((s) => !s.matchId)?.name ?? "");
  const [deepError, setDeepError] = useState<string | null>(null);
  const [deepAnalyzing, setDeepAnalyzing] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [decideOpen, setDecideOpen] = useState(false);
  const quote = namingQuote(c);
  const source = splitSourceLabel(c.source);
  // The escalation gates and the quality risks name mostly the same problems: one list.
  const reasons = [
    ...new Set([...(e.metadata?.escalationReasons ?? []), ...(c.quality?.risks ?? [])]),
  ];

  const handleDeepAnalysis = async () => {
    setDeepAnalyzing(true);
    setDeepError(null);
    try {
      // The reading is checked against every name ever discarded, and the page holds only the queue.
      await svc.candidates.load();
      const { text, source, context, post } = await analysisOfCandidate(c, svc.dispatches);
      const result = await runTwoTier(
        text,
        source,
        {
          ...svc,
          escalationThreshold: svc.settings.escalationThreshold,
          autoMergeThreshold: svc.settings.autoMergeThreshold,
          autoPromoteThreshold: svc.settings.autoPromoteThreshold,
          autoDiscardThreshold: svc.settings.autoDiscardThreshold,
          heuristicFirst: svc.settings.heuristicFirst,
          forceDeepAnalysis: true,
        },
        context,
      );
      if (post) {
        // As it is now: another of its candidates may have been read again meanwhile.
        const current = svc.dispatches.list().find((d) => d.id === post.id) ?? post;
        svc.dispatches.update(post.id, relinked(current, c.id, result));
      }
      svc.candidates.update(c.id, {
        status: "discarded",
        resolvedBy: "analyst",
        supersededBy: result.candidate.id,
      });
    } catch (err) {
      setDeepError(err instanceof Error ? err.message : "Deep analysis failed");
    } finally {
      setDeepAnalyzing(false);
    }
  };

  return (
    <div className="min-w-0 break-words p-2">
      <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-lg font-semibold">
        {system.entry ? (
          <>
            <span>Likely</span> <SystemChip id={system.entry.id} name={system.entry.name} />
            {system.entry.name.toLowerCase() !== system.name.toLowerCase() && (
              <span className="text-sm font-normal text-muted-foreground">
                named “{system.name}” in the post
              </span>
            )}
          </>
        ) : (
          <>
            {system.name}{" "}
            <span className="text-sm font-normal text-muted-foreground">
              {system.unnamed ? "the post gives no name" : "a name the catalogue does not have"}
            </span>
          </>
        )}
      </h3>
      {quote ? (
        <blockquote className="mt-2 max-w-[76ch] border-l-2 border-input pl-3 text-sm leading-6 text-pretty">
          “{quote}”
        </blockquote>
      ) : (
        <ExpandableText text={c.raw} className="mt-2 text-sm" />
      )}
      <p className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {source.url ? (
          <ExternalSourceLink href={source.url}>{source.name}</ExternalSourceLink>
        ) : (
          <span>{source.name}</span>
        )}
        <span title="Outlets with this name or entry in the queue, or set aside for want of a second one">
          reported by {outletsText(outlets)}
        </span>
        <span>
          {ageInDays(c, now) === 0 ? "came in today" : `waiting ${ageText(ageInDays(c, now))}`}
        </span>
      </p>
      {standing && (
        <p className="mt-2 text-xs text-muted-foreground">
          <Tag caps={false}>{standing.label}</Tag> {standing.resolves}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {e.specs.map((s, i) => (
          <Tag key={i} tone="primary">
            {s.label}: {extractedFigure(s)}
          </Tag>
        ))}
        {e.rfBands.map((b) => (
          <Tag key={b}>{b}</Tag>
        ))}
      </div>
      <DisclosureRow
        as="div"
        size="sm"
        className="mt-3"
        title="Details"
        open={detailsOpen}
        onToggle={() => setDetailsOpen((o) => !o)}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Tag>Tier {c.tier}</Tag>
          <ConfidenceMeter
            value={e.confidence}
            discardBelow={svc.settings.autoDiscardThreshold}
            mergeFrom={svc.settings.autoMergeThreshold}
          />
          {e.domain && <Tag>{e.domain}</Tag>}
          {/\bdeep model:\s*not/i.test(e.rationale) && (
            <Tag tone="danger">deep model questioned identity</Tag>
          )}
          {!e.specs.length && <Tag tone="accent">mention-only</Tag>}
          {(c.quality?.risks.includes("multi-system-attribution") ||
            systems.some((s) => !s.matchId && s.variantOf)) && (
            <Tag tone="danger">unresolved base/variant</Tag>
          )}
          {e.metadata?.model && (
            <span className="break-all font-mono text-2xs text-muted-foreground">
              {e.metadata.model}
            </span>
          )}
        </div>
        <p className="mt-2 break-words text-sm text-foreground/80">{e.rationale}</p>
        {reasons.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {reasons.map((r) => (
              <Tag key={r} caps={false}>
                {r}
              </Tag>
            ))}
          </div>
        )}
        {c.quality && (
          <p className="mt-2 font-mono text-2xs text-muted-foreground">
            {c.quality.evidenceSpecCount}/{c.quality.specCount} specs with evidence
            {c.quality.systemNames.length ? ` · ${c.quality.systemNames.join(", ")}` : ""}
          </p>
        )}
        {e.systemExtractions && e.systemExtractions.length > 0 && (
          <div className="mt-3 space-y-2 border-l-2 border-accent/30 pl-3">
            <Eyebrow>Per-system attribution</Eyebrow>
            {e.systemExtractions.map((system) => (
              <div key={`${system.matchId ?? system.name}`} className="text-xs">
                <p className="font-semibold">
                  {system.name} · {Math.round(system.confidence * 100)}%
                  {system.variantOf ? ` · variant of ${system.variantOf}` : ""}
                </p>
                <p className="text-muted-foreground">
                  {system.specs.map((s) => `${s.label}: ${extractedFigure(s)}`).join(" · ") ||
                    "Identity only; facts need review"}
                </p>
              </div>
            ))}
          </div>
        )}
        {quote && (
          <div className="mt-3">
            <Eyebrow>The whole report</Eyebrow>
            <ExpandableText text={c.raw} className="mt-1 text-sm" />
          </div>
        )}
      </DisclosureRow>
      <DisclosureRow
        as="div"
        size="sm"
        className="mt-3"
        title="Decide yourself"
        keepMounted
        open={decideOpen}
        onToggle={() => setDecideOpen((o) => !o)}
      >
        {systems.length > 0 && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[11px] uppercase text-muted-foreground">Detected:</span>
            {systems.map((s) => (
              <ChipButton
                key={s.name}
                title="Use this name, and its catalog match as the merge target"
                onClick={() => {
                  setName(s.name);
                  if (s.matchId) setTarget(s.matchId);
                }}
              >
                {s.name}
                {s.matchId
                  ? ` = ${s.matchId}`
                  : s.variantOf
                    ? ` · new variant of ${s.variantOf}`
                    : " · new"}
              </ChipButton>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {c.raw.trim() && <TranslateButton text={c.raw} />}
          <Btn
            variant="ghost"
            onClick={handleDeepAnalysis}
            disabled={deepAnalyzing || !c.raw.trim()}
          >
            {deepAnalyzing ? "Deep analyzing…" : "Deep analyze"}
          </Btn>
          {deepError && <span className="font-mono text-xs text-destructive">{deepError}</span>}
        </div>
        <CandidateDecision
          c={c}
          name={name}
          setName={setName}
          target={target}
          setTarget={setTarget}
        />
      </DisclosureRow>
    </div>
  );
}
