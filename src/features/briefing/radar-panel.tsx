import { Link } from "@tanstack/react-router";
import { ScanLine } from "lucide-react";
import type { ReactNode } from "react";
import { isStatusFirst, type FirstKind, type FirstRow } from "@/entities/radar/firsts";
import type { FigureRow } from "@/entities/radar/figures";
import type { RadarResult } from "@/entities/radar/result";
import { isLate } from "@/shared/contracts/radar";
import { useRadar } from "@/shared/infra/radar/use-radar";
import { SystemChip } from "@/shared/ui/links";
import { Btn, EmptyNote, Panel } from "@/shared/ui/primitives";
import { AboveChips } from "@/shared/ui/radar-chips";
import {
  changeText,
  figureInText,
  noNightText,
  num,
  readChange,
  spanText,
  noFigureText,
  notListedText,
} from "@/shared/ui/radar-words";
import { TimeAgo } from "@/shared/ui/time-ago";

const SHOWN = 3;

/**
 * The radar's week in a few lines, from its stored night. Nothing is counted for it here. It is not the
 * Briefing's own seven days, so it says its dates.
 */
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
          {latest && <span>{spanText(latest.result.week.from, latest.result.week.to)}</span>}
          {latest && isLate(latest.computedAt, Date.now()) && (
            <span className="text-warning">
              counted <TimeAgo iso={latest.computedAt} />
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
      {answer && !latest && <EmptyNote>{noNightText(answer)}</EmptyNote>}
      {latest && <Week result={latest.result} />}
    </Panel>
  );
}

/** Chips in a sentence, with commas between them. */
const InText = <T,>({
  rows,
  of,
  children,
}: {
  rows: readonly T[];
  of: (row: T) => { id: string; name: string };
  children?: (row: T) => ReactNode;
}) => (
  <>
    {rows.map((r, i) => (
      <span key={i}>
        {i > 0 && (children ? "; " : ", ")}
        <SystemChip id={of(r).id} name={of(r).name} className="align-middle" />
        {children?.(r)}
      </span>
    ))}
  </>
);

const STATUS = ["strike", "delivery", "production"] as const satisfies readonly FirstKind[];
/** What the row is told as: the first of these it has. */
const statusOf = ({ firsts }: FirstRow) => STATUS.find((k) => firsts.some((f) => f.kind === k));

function Changes({ result }: { result: RadarResult }) {
  const firsts = result.firsts.rows.filter(isStatusFirst).slice(0, SHOWN);
  const figures = result.figures.rows.filter((f) => f.week === 0).slice(0, SHOWN);
  const disputed = (f: FigureRow) => f.state === "disputed" || f.state === "one_later";
  const kinds = [
    { label: "In dispute", rows: figures.filter(disputed) },
    { label: "Changed", rows: figures.filter((f) => !disputed(f)) },
  ].filter((k) => k.rows.length);
  return (
    <p>
      {STATUS.map((kind) => {
        const rows = firsts.filter((r) => statusOf(r) === kind);
        return (
          rows.length > 0 && (
            <span key={kind}>
              First {kind} we have read of: <InText rows={rows} of={(r) => r} />.{" "}
            </span>
          )
        );
      })}
      {!firsts.length && "No first strike, delivery or production. "}
      {kinds.map(({ label, rows }) => (
        <span key={label}>
          {label}:{" "}
          <InText rows={rows} of={(f) => f}>
            {(f) => ` ${figureInText(f)}, ${changeText(f)}`}
          </InText>
          .{" "}
        </span>
      ))}
      {!figures.length &&
        `${noFigureText("in that week")} ${notListedText(result.figures.leftOut) ?? ""}`}
    </p>
  );
}

function Week({ result }: { result: RadarResult }) {
  const { above } = result.mostReported;
  const rows = above.rows.slice(0, SHOWN);
  return (
    <div className="space-y-3 text-sm">
      <p>{readChange(result.strip)}</p>
      {rows.length ? (
        <div className="space-y-1.5">
          <p>More outlets than in any of the four weeks before:</p>
          <AboveChips rows={rows} />
        </div>
      ) : (
        <p>No system was named by more outlets than in any of the four weeks before.</p>
      )}
      <Changes result={result} />
      <p className="text-xs text-muted-foreground">
        Outlets that repeat each other count once and new ones are left out, so counts are lower
        than in Most reported.
        {rows.length > 0 &&
          ` ${num(rows.length)} of ${num(above.over)} shown; some pass by chance.`}
      </p>
    </div>
  );
}
