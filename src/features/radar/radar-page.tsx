import type { RadarResult } from "@/entities/radar/result";
import { RADAR_SCAN_TIME, type RadarAnswer } from "@/shared/contracts/radar";
import { useRadar } from "@/shared/infra/radar/use-radar";
import { PageLinks } from "@/shared/ui/explain";
import { Btn, EmptyState, Loading, PageTitle } from "@/shared/ui/primitives";
import { TimeAgo } from "@/shared/ui/time-ago";
import { dayText, daysText } from "./copy";
import { GapsPanel, MostReportedPanel, NewEntriesPanel } from "./lists";
import { PromisesPanel } from "./promises-panel";
import { StripPanel } from "./strip-panel";

/** What stood out in the week, and what else could explain it: one stored night, only read. */
export function RadarPage() {
  const radar = useRadar();
  const answer = radar.status === "ready" ? radar.answer : undefined;
  const latest = answer?.status === "server" ? answer.latest : null;
  return (
    <div className="space-y-6">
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
    : "The radar is switched off on the server (radar_scan), so no new night is counted.";
  if (!latest)
    return (
      <EmptyState>
        {unreadable
          ? `The night of ${dayText(unreadable)} was stored by another version of the app and cannot be shown. `
          : "No night has been counted yet. "}
        {next}
      </EmptyState>
    );
  const late = Date.now() - Date.parse(latest.computedAt) > LATE_MS;
  return (
    <>
      {(late || unreadable || !scanning) && (
        <p
          role="status"
          className="rounded-lg border border-warning/40 bg-warning/5 p-(--panel-pad) text-sm"
        >
          This is the night of {dayText(latest.night)}, counted <TimeAgo iso={latest.computedAt} />,
          and not last night&apos;s.{" "}
          {unreadable &&
            `A newer one, of ${dayText(unreadable)}, was stored by another version of the app. `}
          {scanning ? "The Operations page shows how the job radar:scan has gone." : next}
        </p>
      )}
      <Night result={latest.result} />
    </>
  );
}

function Night({ result }: { result: RadarResult }) {
  return (
    <>
      <PageLinks>
        <a href="#read">What was read</a>
        <a href="#new">New</a>
        <a href="#reported">Most reported</a>
        <a href="#missing">Missing</a>
        <a href="#later">Not possible yet</a>
      </PageLinks>
      <p className="text-sm text-muted-foreground">
        How often a row here is worth acting on has not been measured.{" "}
        {result.networks === "unread" &&
          "Which outlets habitually carry each other's text could not be read that night, so the number of separate sources may be too high. "}
        Two outlets count as one source on a day when they carry the same text or picture, name the
        other as their source, or habitually repeat it.
      </p>
      <StripPanel strip={result.strip} />
      <NewEntriesPanel list={result.newEntries} rows={result.rows} />
      <MostReportedPanel list={result.mostReported} rows={result.rows} />
      <GapsPanel gaps={result.gaps} />
      <PromisesPanel promises={result.promises} />
    </>
  );
}
