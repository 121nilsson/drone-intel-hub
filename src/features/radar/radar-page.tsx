import type { RadarResult } from "@/entities/radar/result";
import { RADAR_SCAN_TIME, type RadarAnswer, type RadarSteers } from "@/shared/contracts/radar";
import { useRadar } from "@/shared/infra/radar/use-radar";
import { Btn, EmptyState, Loading, PageTitle } from "@/shared/ui/primitives";
import { SectionNav } from "@/shared/ui/section-nav";
import { TimeAgo } from "@/shared/ui/time-ago";
import { dayText, daysText } from "./copy";
import { FiguresPanel } from "./figures-panel";
import { FirstsPanel } from "./firsts-panel";
import { GapsPanel, MostReportedPanel, NewEntriesPanel } from "./lists";
import { PromisesPanel } from "./promises-panel";
import { StripPanel } from "./strip-panel";
import { SummaryPanel } from "./summary-panel";
import { TechnologyPanel } from "./technology-panel";
import { UsualPanel } from "./usual-panel";
import { WhoSaysPanel } from "./who-says-panel";

const sectionsOf = (result: RadarResult) => [
  { id: "short", label: "In short" },
  { id: "read", label: "What was read" },
  { id: "new", label: "New" },
  ...(result.moreThanUsual ? [{ id: "usual", label: "More than usual" }] : []),
  { id: "reported", label: "Most reported" },
  { id: "firsts", label: "Firsts" },
  { id: "figures", label: "Changed figures" },
  { id: "maker", label: "Maker and others" },
  { id: "technology", label: "Technology" },
  { id: "missing", label: "No confirmed figure" },
  ...(result.promises.length ? [{ id: "later", label: "Not yet" }] : []),
];

/** What stood out in the week, and what else could explain it: one stored night, only read. */
export function RadarPage() {
  const radar = useRadar();
  const answer = radar.status === "ready" ? radar.answer : undefined;
  const latest = answer?.status === "server" ? answer.latest : null;
  return (
    <div className="space-y-6 [--panel-scroll-offset:calc(var(--app-header-height)+56px)]">
      <PageTitle
        subtitle={
          latest ? (
            <>
              Posts collected {daysText(latest.result.week.from, latest.result.week.to)}, counted{" "}
              <TimeAgo iso={latest.computedAt} />
            </>
          ) : (
            "What stood out in the week's reporting, and what else could explain it"
          )
        }
      >
        Radar
      </PageTitle>
      {radar.status === "loading" && <Loading label="Loading the radar…" />}
      {radar.status === "failed" && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-(--panel-pad) text-sm"
        >
          <p className="min-w-0 flex-1">
            <span className="font-semibold text-destructive">The radar could not be loaded.</span>{" "}
            <span className="text-muted-foreground">{radar.error}</span>
          </p>
          <Btn variant="ghost" onClick={radar.retry}>
            Try again
          </Btn>
        </div>
      )}
      {answer && <Answer answer={answer} />}
    </div>
  );
}

/** A night is a day old when the next one is due; past this, one was missed. */
const LATE_MS = 30 * 3_600_000;

function Answer({ answer }: { answer: RadarAnswer }) {
  if (answer.status === "no_db")
    return (
      <EmptyState>
        The radar compares weeks of recorded posts, and there is no database to record them in.
      </EmptyState>
    );
  const { latest, unreadable, scanning } = answer;
  const next = scanning
    ? `The next one is counted at ${RADAR_SCAN_TIME}.`
    : "The nightly count is switched off on the server (radar_scan), so no new night is counted.";
  if (!latest)
    return (
      <EmptyState>
        {unreadable
          ? `The night of ${dayText(unreadable)} was stored by another version of the app and cannot be shown. `
          : "No night has been counted yet. "}
        {next}
      </EmptyState>
    );
  const old = Date.now() - Date.parse(latest.computedAt) > LATE_MS || !!unreadable;
  return (
    <>
      {(old || !scanning) && (
        <p
          role="status"
          className="rounded-lg border border-warning/40 bg-warning/5 p-(--panel-pad) text-sm"
        >
          {old ? (
            <>
              This is the night of {dayText(latest.night)}, counted{" "}
              <TimeAgo iso={latest.computedAt} />, and not last night&apos;s.{" "}
              {unreadable &&
                `A newer one, of ${dayText(unreadable)}, was stored by another version of the app. `}
              {scanning ? "The Operations page shows how the job radar:scan has gone." : next}
            </>
          ) : (
            `The nightly count is switched off on the server (radar_scan). This is the last one, from ${dayText(latest.night)}.`
          )}
        </p>
      )}
      <Night result={latest.result} steers={answer.steers} />
    </>
  );
}

function Night({ result, steers }: { result: RadarResult; steers: RadarSteers }) {
  return (
    <>
      <SectionNav sections={sectionsOf(result)} label="Sections of the Radar page" />
      <SummaryPanel result={result} />
      <StripPanel strip={result.strip} />
      <NewEntriesPanel list={result.newEntries} result={result} />
      {result.moreThanUsual && <UsualPanel list={result.moreThanUsual} result={result} />}
      <MostReportedPanel list={result.mostReported} result={result} />
      <FirstsPanel list={result.firsts} result={result} />
      <FiguresPanel list={result.figures} result={result} steers={steers} />
      <WhoSaysPanel list={result.whoSays} />
      <TechnologyPanel spreading={result.spreading} terms={result.newTerms} />
      <GapsPanel gaps={result.gaps} steers={steers} />
      <PromisesPanel promises={result.promises} />
    </>
  );
}
