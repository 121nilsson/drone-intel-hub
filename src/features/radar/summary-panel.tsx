import { ScanLine } from "lucide-react";
import type { ReactNode } from "react";
import { MIN_SOURCES } from "@/entities/radar/most-reported";
import { MIN_OUTLETS_ENTRY } from "@/entities/radar/new-entries";
import type { RadarResult } from "@/entities/radar/result";
import { SystemChip } from "@/shared/ui/links";
import { Num, Panel } from "@/shared/ui/primitives";
import { AboveChips } from "@/shared/ui/radar-chips";
import { count, num, rangeOf, readText } from "@/shared/ui/radar-words";
import { NOT_COUNTED } from "./copy";

/** New entries named here; the rest are a link away. */
const NAMED = 5;

const linkClass =
  "font-medium text-primary underline-offset-[3px] hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center";

function Line({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5 border-t border-border py-3 first:border-t-0 first:pt-0">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      {children}
    </div>
  );
}

const Chips = ({ children }: { children: ReactNode }) => (
  <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">{children}</ul>
);

/**
 * The night in a few lines, for a reader with a minute. Every one is a count but "more than usual",
 * which is there once enough weeks are recorded to say it.
 */
export function SummaryPanel({ result }: { result: RadarResult }) {
  const { strip, mostReported, moreThanUsual: usual, newEntries, gaps } = result;
  const { above } = mostReported;
  const week = result.rows[0];
  const more = newEntries.over - Math.min(NAMED, newEntries.entries.length);
  return (
    <Panel id="short" title="The week in short" icon={ScanLine}>
      <Line title="What was read">
        <p className="text-sm text-foreground">{readText(strip)}</p>
        {result.networks === "unread" && (
          <p className="text-sm text-warning">
            Which outlets habitually repeat each other could not be read that night, so the numbers
            of separate outlets may be too high.
          </p>
        )}
      </Line>
      {usual && (
        <Line title="Reported more than usual">
          {usual.rows.length ? (
            <>
              <Chips>
                {usual.rows.slice(0, NAMED).map((r) => (
                  <li key={r.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <SystemChip id={r.id} name={r.name} />
                    <span>
                      <Num>{r.steady}</Num>, was <Num>{rangeOf(r.usual.min, r.usual.max)}</Num> in{" "}
                      {count(r.usual.weeks, "week")}
                    </span>
                  </li>
                ))}
              </Chips>
              <p className="text-xs text-muted-foreground">
                Separate outlets, without those new to the counts: more than in any week compared
                and at least twice their median. {Math.min(NAMED, usual.rows.length)} of{" "}
                {usual.over} shown.{" "}
                <a href="#usual" className={linkClass}>
                  The list
                </a>
              </p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              No system was reported more than usual this week.
            </p>
          )}
        </Line>
      )}
      <Line title="Above all four weeks before, also without outlets new to the counts">
        {above.rows.length ? (
          <>
            <AboveChips rows={above.rows} />
            <p className="text-xs text-muted-foreground">
              Separate outlets. One is new to the counts when, in the four weeks before,{" "}
              {NOT_COUNTED}. {above.rows.length} of {above.over} shown, the furthest above first.
              With four weeks to compare, a system can pass this by chance; it is a count, not a
              verdict.
              {usual && " It is a weaker fact than more than usual, which compares more weeks."}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            No system was above all four weeks before once the outlets new to the counts are left
            out.
          </p>
        )}
      </Line>
      <Line title="New in the catalogue">
        {newEntries.entries.length ? (
          <>
            <p className="text-sm text-foreground">
              {count(newEntries.over, "system")} named by at least {MIN_OUTLETS_ENTRY} outlets:
            </p>
            <Chips>
              {newEntries.entries.slice(0, NAMED).map((e) => (
                <li key={e.id} className="min-w-0">
                  <SystemChip id={e.id} name={e.name} />
                </li>
              ))}
              {more > 0 && (
                <li>
                  <a href="#new" className={linkClass}>
                    {num(more)} more
                  </a>
                </li>
              )}
            </Chips>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            No new entry was named by at least {MIN_OUTLETS_ENTRY} outlets.
          </p>
        )}
      </Line>
      <Line title="Firsts and changed figures">
        <p className="text-sm text-foreground">
          <a href="#firsts" className={linkClass}>
            {count(week?.firsts ?? 0, "system")}
          </a>{" "}
          with a first we have read of this week, and{" "}
          <a href="#figures" className={linkClass}>
            {count(week?.figures ?? 0, "case")}
          </a>{" "}
          where a report of the week changed or contradicts a confirmed figure.
        </p>
      </Line>
      <Line title="Without a confirmed figure">
        <p className="text-sm text-foreground">
          {gaps.over ? (
            <>
              <a href="#missing" className={linkClass}>
                {count(gaps.over, "system")}
              </a>{" "}
              named by at least {MIN_SOURCES} separate outlets
            </>
          ) : (
            `No system named by at least ${MIN_SOURCES} separate outlets is left to search for.`
          )}
        </p>
      </Line>
      <p className="border-t border-border pt-3 text-xs text-muted-foreground">
        Not measured yet: how often a row here turns out to matter.
      </p>
    </Panel>
  );
}
