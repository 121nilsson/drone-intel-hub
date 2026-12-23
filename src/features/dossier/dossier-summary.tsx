import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { translateText, generateSystemSummary } from "@/shared/infra/ai-proxy.functions";
import { briefFields, briefStatus } from "@/shared/infra/dossier-brief";
import { useAttached, useServices } from "@/shared/infra/use-services";
import { detectLanguagePreD0 } from "@/entities/normalization/language-legacy";
import { awaitingBrief, summaryView } from "./summary-view";
import { shownBrief, type BriefFigure } from "@/entities/drone/brief-standing";
import { type Drone } from "@/entities/drone/types";
import { Collapsible } from "@/shared/ui/collapsible";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Prose } from "@/shared/ui/prose";
import { Btn, Eyebrow, StandingTag } from "@/shared/ui/primitives";
import { dayText } from "@/shared/ui/event-labels";
import { SummaryText } from "@/shared/ui/summary-text";

/**
 * The brief a model wrote from the evidence of its day, as far as the catalogue bears it out
 * (entities/drone/brief-standing.ts): each figure it names carries the standing the catalogue gives
 * it now, so the text and the figures above it cannot disagree. Its suggested next checks are for a
 * person to do and are not shown; the collection of missing sources reads them.
 */
function SystemBrief({
  brief,
  specs,
}: {
  brief: NonNullable<Drone["llmBrief"]>;
  specs: Drone["specs"];
}) {
  const shown = useMemo(() => shownBrief(brief, specs), [brief, specs]);
  return (
    <Prose className="max-w-3xl">
      {shown.overview && <SummaryText text={shown.overview} />}
      {shown.facts.length > 0 && (
        <section>
          <Eyebrow>Reported facts</Eyebrow>
          <ul className="mt-1 list-disc space-y-1.5 pl-5">
            {shown.facts.map((fact, i) => (
              <li key={i}>
                {fact.text}
                <FactStanding figures={fact.figures} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <BriefList title="Caveats" items={shown.caveats} />
      <BriefList title="Sources and provenance" items={shown.provenance} />
      {shown.leftOut > 0 && (
        <p className="text-xs text-muted-foreground">
          {shown.leftOut} {shown.leftOut === 1 ? "line" : "lines"} of the text left out: they say
          how firm a figure was when it was written, comment on one, or give one that has been ruled
          out.
        </p>
      )}
    </Prose>
  );
}

function BriefList({ title, items }: { title: string; items: readonly string[] }) {
  if (!items.length) return null;
  return (
    <section>
      <Eyebrow>{title}</Eyebrow>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

/** The catalogue's word on each figure in a line, once per attribute and standing. */
function FactStanding({ figures }: { figures: readonly BriefFigure[] }) {
  const once = [...new Map(figures.map((f) => [`${f.label ?? f.text}|${f.standing}`, f])).values()];
  if (!once.length) return null;
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {once.map((f) => (
        <span
          key={`${f.text}|${f.label ?? ""}`}
          className="inline-flex flex-wrap items-center gap-1"
        >
          {f.standing === "unknown"
            ? `${f.text}: not among the catalogue's figures`
            : `${f.label}, ${f.text}`}
          {f.standing === "confirmed" && ": confirmed"}
          {f.standing === "unchecked" && ": not checked"}
          {f.standing === "unconfirmed" && <StandingTag state="unconfirmed" />}
          {f.disputed && <StandingTag state="disputed" />}
        </span>
      ))}
    </span>
  );
}

/** When the brief on the page was written. */
export function BriefDate({ drone }: { drone: Drone }) {
  const at = drone.llmBrief && drone.llmSummaryGeneratedAt;
  if (!at) return null;
  return (
    <span className="text-xs text-muted-foreground">
      Written <time dateTime={at}>{dayText(at.slice(0, 10))}</time>
    </span>
  );
}

/** Lines of a dossier's brief or summary shown before "Show more". */
const BRIEF_LINES = 5;

export function DossierSummary({
  drone,
  svc,
}: {
  drone: Drone;
  svc: ReturnType<typeof useServices>;
}) {
  const translateFn = useServerFn(translateText);
  // The repository is stable; `svc` itself changes whenever any setting does, and depending on it
  // here sent a new translation request for every change while the page was opening.
  const drones = svc.drones;
  const generateFn = useServerFn(generateSystemSummary);
  const generatedSummary = drone.llmSummary;
  const sourceSummary = drone.summary;
  const summary = generatedSummary ?? sourceSummary;
  const storageSummary = drone.summaryEnglish;
  // Text that is already English is not sent anywhere: a translator given English has no target.
  const likelyEnglish = Boolean(generatedSummary) || detectLanguagePreD0(sourceSummary) === "en";
  // Nothing below starts before the store has attached, because the server's AI configuration
  // arrives with it. Starting earlier meant acting on defaults and then again on the real values.
  const ready = useAttached();
  const [translated, setTranslated] = useState<string | null>(null);
  const [translating, setTranslating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [briefGenerating, setBriefGenerating] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);
  const [originalOpen, setOriginalOpen] = useState(false);
  const briefAttempted = useRef<string | null>(null);
  // Missing, changed facts, or a parser failure; age alone is not a reason (shared with the job).
  const status = briefStatus(drone);
  const briefFingerprint = status.fingerprint;
  const briefNeedsWork = status.needsWork;
  // Only where neither the job nor the switch says otherwise does opening the page call a model.
  const jobWrites = svc.briefWriter === "job";
  const waitingOnPage = briefNeedsWork && svc.briefWriter === "page";
  const holdTranslation = awaitingBrief({
    ready,
    aiConfigured: svc.aiConfigured,
    briefNeedsWork: waitingOnPage,
    briefError,
    hasBrief: Boolean(drone.llmBrief),
  });

  useEffect(() => {
    // A generated brief is English and is the steady-state content; translating the scrape
    // summary around it would make the panel rewrite itself twice on open.
    if (drone.llmBrief) {
      setTranslated(null);
      setError(null);
      setTranslating(false);
      return;
    }
    if (storageSummary) {
      setTranslated(generatedSummary ? null : storageSummary);
      setError(null);
      setTranslating(false);
      return;
    }
    if (likelyEnglish || generatedSummary) {
      setTranslated(null);
      setError(null);
      setTranslating(false);
      return;
    }
    // The brief replaces this text, so translating it first only adds a step to the panel.
    if (holdTranslation) return;
    let cancelled = false;
    setTranslating(true);
    setError(null);
    void translateFn({ data: { text: sourceSummary } })
      .then((res) => {
        if (cancelled) return;
        if (res.ok) {
          setTranslated(res.translated);
          try {
            // The page shows a merge group as one entry; the write goes to the stored document.
            const stored = drones.get(drone.id);
            if (stored)
              drones.upsert({ ...stored, summaryEnglish: res.translated }, (fresh) => ({
                ...fresh,
                summaryEnglish: res.translated,
              }));
          } catch (err) {
            console.warn("[dossier] could not persist translated summary", err);
          }
        } else setError(res.error);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Translation failed");
      })
      .finally(() => {
        if (!cancelled) setTranslating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    drone,
    generatedSummary,
    likelyEnglish,
    sourceSummary,
    storageSummary,
    drones,
    holdTranslation,
    translateFn,
  ]);

  const runBriefGeneration = useCallback(
    async (force = false) => {
      if (!svc.aiConfigured) {
        setBriefError("Configure an AI model in settings to generate a system brief.");
        return;
      }
      if (!force && !waitingOnPage) return;
      setBriefGenerating(true);
      setBriefError(null);
      try {
        const result = await generateFn({ data: { drone } });
        if (!result.ok) {
          setBriefError(result.error);
          return;
        }
        const brief = briefFields(result.brief, briefFingerprint, new Date().toISOString());
        const stored = svc.drones.get(drone.id);
        if (stored) svc.drones.upsert({ ...stored, ...brief }, (fresh) => ({ ...fresh, ...brief }));
      } catch (err) {
        setBriefError(err instanceof Error ? err.message : "AI brief failed");
      } finally {
        setBriefGenerating(false);
      }
    },
    [waitingOnPage, briefFingerprint, drone, svc, generateFn],
  );

  useEffect(() => {
    if (!ready || !svc.aiConfigured) return;
    if (!waitingOnPage) return;
    const generationKey = `${drone.id}:${briefFingerprint}:${drone.llmSummaryGeneratedAt ?? "never"}`;
    if (briefAttempted.current === generationKey) return;
    briefAttempted.current = generationKey;
    void runBriefGeneration(false);
  }, [
    briefFingerprint,
    waitingOnPage,
    drone.id,
    drone.llmSummaryGeneratedAt,
    ready,
    svc.aiConfigured,
    runBriefGeneration,
  ]);

  // A stored translation is read from the entry itself, not from the state the effect fills after
  // the first paint, so the page does not open on the scraped text and then switch.
  const english = translated ?? (!generatedSummary && storageSummary ? storageSummary : null);
  const view = summaryView({
    hasBrief: Boolean(drone.llmBrief),
    ready,
    aiConfigured: svc.aiConfigured,
    briefNeedsWork: waitingOnPage,
    briefError,
    translated: english,
    translating,
  });

  // Not while a translation is on its way: it is saved to the entry and is part of the facts, so a
  // brief asked for before it lands would read as out of date the moment it was stored.
  const briefButton = ready && !translating && !briefGenerating && (
    <div className="flex flex-wrap gap-2 pt-1">
      <Btn variant="ghost" onClick={() => void runBriefGeneration(true)}>
        {generatedSummary ? "Regenerate AI brief" : "Generate AI brief"}
      </Btn>
    </div>
  );

  if (view === "translated") {
    return (
      <div className="space-y-2">
        <Collapsible lines={BRIEF_LINES} className="max-w-3xl text-base leading-relaxed">
          <p className="[overflow-wrap:anywhere]">{english}</p>
        </Collapsible>
        <DisclosureRow
          as="div"
          size="sm"
          className="max-w-3xl"
          title={
            <span className="font-mono text-xs font-normal text-muted-foreground">Original</span>
          }
          meta={likelyEnglish ? "English" : "source language"}
          open={originalOpen}
          onToggle={() => setOriginalOpen((o) => !o)}
        >
          <p className="text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
            {summary}
          </p>
        </DisclosureRow>
        {(briefGenerating || (ready && holdTranslation)) && (
          <p className="animate-pulse font-mono text-xs text-muted-foreground">
            Generating intelligence summary...
          </p>
        )}
        {!holdTranslation && briefButton}
        {briefError && <p className="font-mono text-xs text-destructive">{briefError}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {view === "translating" && (
        <p className="max-w-3xl animate-pulse font-mono text-sm text-muted-foreground">
          Translating summary...
        </p>
      )}
      <Collapsible lines={BRIEF_LINES} className="text-sm leading-relaxed">
        {drone.llmBrief ? (
          <SystemBrief brief={drone.llmBrief} specs={drone.specs} />
        ) : (
          <SummaryText text={summary} />
        )}
      </Collapsible>
      {(view === "generating" || briefGenerating) && (
        <p className="animate-pulse font-mono text-xs text-muted-foreground">
          Generating intelligence summary...
        </p>
      )}
      {view !== "generating" && briefButton}
      {ready && !briefGenerating && drone.llmSummaryGeneratedAt && drone.llmBrief && (
        <p className="font-mono text-xs text-muted-foreground">
          {!status.needsWork
            ? "The evidence is the same as when it was written."
            : jobWrites
              ? "The evidence has changed since it was written. A new brief waits its turn; systems in this week's reports go first."
              : svc.briefWriter === "button"
                ? "The evidence has changed since it was written. A new brief is written only when you ask for one."
                : "The evidence has changed since it was written."}
        </p>
      )}
      {ready && jobWrites && svc.aiConfigured && !drone.llmBrief && status.needsWork && (
        <p className="font-mono text-xs text-muted-foreground">
          A brief waits its turn to be written; systems in this week&apos;s reports go first.
        </p>
      )}
      {briefError && <p className="font-mono text-xs text-destructive">{briefError}</p>}
    </div>
  );
}
