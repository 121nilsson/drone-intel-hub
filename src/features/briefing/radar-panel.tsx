import { Link } from "@tanstack/react-router";
import { ScanLine } from "lucide-react";
import type { ReactNode } from "react";
import { MIN_OUTLETS_ENTRY } from "@/entities/radar/new-entries";
import type { RadarResult } from "@/entities/radar/result";
import { useRadar } from "@/shared/infra/radar/use-radar";
import { Btn, EmptyNote, Panel } from "@/shared/ui/primitives";
import { AboveChips } from "@/shared/ui/radar-chips";
import { count, readText } from "@/shared/ui/radar-words";
import { TimeAgo } from "@/shared/ui/time-ago";

const SHOWN = 3;

/** The radar's week in a few lines, from its stored night. Nothing is counted for it here. */
export function RadarPanel() {
  const radar = useRadar();
  const answer = radar.status === "ready" ? radar.answer : undefined;
  const latest = answer?.status === "server" ? answer.latest : null;
  return (
    <Panel
      icon={ScanLine}
      title="Radar"
      right={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {latest && (
            <span>
              Counted <TimeAgo iso={latest.computedAt} />
            </span>
          )}
          <Link
            to="/radar"
            className="text-[13px] font-medium text-primary underline-offset-[3px] hover:underline"
          >
            Open radar
          </Link>
        </span>
      }
    >
      {radar.status === "loading" && <EmptyNote>Loading the radar…</EmptyNote>}
      {radar.status === "failed" && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          <p className="min-w-0 flex-1 text-muted-foreground">
            The radar could not be loaded: {radar.error}
          </p>
          <Btn variant="ghost" size="sm" onClick={radar.retry}>
            Try again
          </Btn>
        </div>
      )}
      {answer && !latest && <EmptyNote>There is no counted week to show yet.</EmptyNote>}
      {latest && <Week result={latest.result} />}
    </Panel>
  );
}

const Muted = ({ children }: { children: ReactNode }) => (
  <p className="text-xs text-muted-foreground">{children}</p>
);

function Week({ result }: { result: RadarResult }) {
  const { above } = result.mostReported;
  const rows = above.rows.slice(0, SHOWN);
  const week = result.rows[0];
  return (
    <div className="space-y-3 text-sm">
      <p>{readText(result.strip)}</p>
      {rows.length ? (
        <div className="space-y-1.5">
          <AboveChips rows={rows} />
          <Muted>
            Separate outlets this week, above all four weeks before, also without outlets new to the
            counts. {rows.length} of {above.over} shown; some pass by chance.
          </Muted>
        </div>
      ) : (
        <Muted>
          No system was above all four weeks before once the outlets new to the counts are left out.
        </Muted>
      )}
      <p>
        {count(result.newEntries.over, "new system")} named by at least {MIN_OUTLETS_ENTRY} outlets,{" "}
        {count(week?.firsts ?? 0, "system")} with a first we have read of, and{" "}
        {count(week?.figures ?? 0, "case")} where a report of the week changed or contradicts a
        confirmed figure.
      </p>
    </div>
  );
}
