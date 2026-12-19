import { useState } from "react";
import { useServices } from "@/shared/infra/use-services";
import { ConfidenceMeter } from "@/shared/ui/confidence";
import { Btn, ChipButton, Tag, Eyebrow } from "@/shared/ui/primitives";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { TranslateButton } from "@/shared/ui/translate-button";
import { runTwoTier } from "@/shared/infra/ingest/pipeline";
import type { Candidate } from "@/entities/drone/types";
import type { QueueStanding } from "@/entities/drone/queue-standing";
import { ExpandableText } from "@/shared/ui/expandable-text";
import { CandidateDecision } from "./candidate-decision";

/**
 * One candidate, opened. The standing and the post come first: what the system is waiting for and
 * what the report says. Everything an analyst can do by hand sits behind "Decide yourself", since
 * the analyst is the override and the queue is worked by rules.
 */
export function CandidateCard({ c, standing }: { c: Candidate; standing?: QueueStanding }) {
  const svc = useServices();
  const e = c.extraction;
  const systems = e.systems ?? [];
  const [target, setTarget] = useState(e.matchId ?? "");
  const [name, setName] = useState(e.name ?? systems.find((s) => !s.matchId)?.name ?? "");
  const [deepError, setDeepError] = useState<string | null>(null);
  const [deepAnalyzing, setDeepAnalyzing] = useState(false);
  const [reasonsOpen, setReasonsOpen] = useState(false);
  const [decideOpen, setDecideOpen] = useState(false);
  const pending = c.status === "pending";

  const handleDeepAnalysis = async () => {
    setDeepAnalyzing(true);
    setDeepError(null);
    try {
      const result = await runTwoTier(c.raw, c.source, {
        ...svc,
        escalationThreshold: svc.settings.escalationThreshold,
        autoMergeThreshold: svc.settings.autoMergeThreshold,
        autoPromoteThreshold: svc.settings.autoPromoteThreshold,
        autoDiscardThreshold: svc.settings.autoDiscardThreshold,
        heuristicFirst: svc.settings.heuristicFirst,
        forceDeepAnalysis: true,
      });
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
      <div className="flex flex-wrap items-center gap-2">
        <Tag>Tier {c.tier}</Tag>
        <ConfidenceMeter
          value={e.confidence}
          discardBelow={svc.settings.autoDiscardThreshold}
          mergeFrom={svc.settings.autoMergeThreshold}
        />
        {e.domain && <Tag>{e.domain}</Tag>}
        {c.resolvedBy === "auto" && <Tag tone="accent">auto</Tag>}
        {/\bdeep model:\s*not/i.test(c.extraction.rationale) && (
          <Tag tone="danger">deep model questioned identity</Tag>
        )}
        {!c.extraction.specs.length && <Tag tone="accent">mention-only</Tag>}
        {(c.quality?.risks.includes("multi-system-attribution") ||
          (c.extraction.systems ?? []).some((s) => !s.matchId && s.variantOf)) && (
          <Tag tone="danger">unresolved base/variant</Tag>
        )}
        <span className="ml-auto max-w-full break-all font-mono text-xs text-muted-foreground">
          {c.source}
        </span>
      </div>
      <h3 className="mt-2 break-words text-lg font-semibold">{e.name ?? "Unnamed system"}</h3>
      {standing && (
        <p className="mt-1 break-words text-xs text-muted-foreground">
          <Tag caps={false}>{standing.label}</Tag> {standing.resolves}
        </p>
      )}
      <ExpandableText text={c.raw} className="mt-2 text-sm" />
      <div className="mt-2 flex flex-wrap gap-1.5">
        {e.specs.map((s, i) => (
          <Tag key={i} tone="primary">
            {s.label}: {String(s.value)}
            {s.unit ? ` ${s.unit}` : ""}
          </Tag>
        ))}
        {e.rfBands.map((b) => (
          <Tag key={b}>{b}</Tag>
        ))}
      </div>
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
                {system.specs
                  .map((s) => `${s.label}: ${String(s.value)}${s.unit ? ` ${s.unit}` : ""}`)
                  .join(" · ") || "Identity only; facts need review"}
              </p>
            </div>
          ))}
        </div>
      )}
      <p className="mt-2 break-words text-sm text-foreground/80">{e.rationale}</p>
      {(() => {
        // The escalation gates and the quality risks name mostly the same problems; one list,
        // folded, keeps the card about the system rather than about the pipeline.
        const reasons = [
          ...new Set([...(e.metadata?.escalationReasons ?? []), ...(c.quality?.risks ?? [])]),
        ];
        if (!reasons.length && !c.quality) return null;
        return (
          <DisclosureRow
            as="div"
            size="sm"
            className="mt-2"
            title={
              <span className="font-mono text-2xs font-normal text-muted-foreground">
                Why it needs review
              </span>
            }
            {...(reasons.length ? { count: reasons.length } : {})}
            open={reasonsOpen}
            onToggle={() => setReasonsOpen((o) => !o)}
          >
            <div className="space-y-1.5 font-mono text-2xs text-muted-foreground">
              {reasons.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {reasons.map((r) => (
                    <Tag key={r} caps={false}>
                      {r}
                    </Tag>
                  ))}
                </div>
              )}
              {c.quality && (
                <p>
                  Confidence {Math.round(c.quality.confidence * 100)}% ·{" "}
                  {c.quality.evidenceSpecCount}/{c.quality.specCount} specs with evidence
                  {c.quality.systemNames.length ? ` · ${c.quality.systemNames.join(", ")}` : ""}
                </p>
              )}
              {e.metadata?.model && <p>Model: {e.metadata.model}</p>}
            </div>
          </DisclosureRow>
        );
      })()}
      {pending ? (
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
              <span className="font-mono text-[11px] uppercase text-muted-foreground">
                Detected:
              </span>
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
      ) : (
        <>
          {c.raw.trim() && (
            <div className="mt-2">
              <TranslateButton text={c.raw} />
            </div>
          )}
          <CandidateDecision
            c={c}
            name={name}
            setName={setName}
            target={target}
            setTarget={setTarget}
          />
        </>
      )}
    </div>
  );
}
