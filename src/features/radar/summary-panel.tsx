import { ScanLine } from "lucide-react";
import type { ReactNode } from "react";
import { FIGURE_WEEKS } from "@/entities/radar/figures";
import { isStatusFirst } from "@/entities/radar/firsts";
import { MIN_SOURCES } from "@/entities/radar/most-reported";
import { MIN_OUTLETS_ENTRY } from "@/entities/radar/new-entries";
import type { RadarResult } from "@/entities/radar/result";
import { SystemChip } from "@/shared/ui/links";
import { Num, Panel } from "@/shared/ui/primitives";
import { AboveChips } from "@/shared/ui/radar-chips";
import {
  changeText,
  count,
  figureInText,
  noFigureText,
  notListedText,
  num,
  rangeOf,
  readText,
} from "@/shared/ui/radar-words";
import { FIGURE_STATE, isUnread, mainExplanation, statusText } from "./copy";

/** Systems named in a line; the rest are a link away. */
const NAMED = 5;
/** Rows told in a sentence each. */
const TOLD = 3;

const linkClass = "font-medium text-primary underline-offset-[3px] hover:underline";

/** The heading leads to the panel the line is taken from. */
function Line({ title, to, children }: { title: string; to: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5 border-t border-border py-3 first:border-t-0 first:pt-0 pointer-coarse:space-y-0">
      <h3 className="text-sm font-semibold text-foreground">
        <a
          href={`#${to}`}
          className="underline-offset-[3px] hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
        >
          {title}
        </a>
      </h3>
      {children}
    </div>
  );
}

const Text = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-foreground">{children}</p>
);
const Muted = ({ children }: { children: ReactNode }) => (
  <p className="text-xs text-muted-foreground">{children}</p>
);
const None = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted-foreground">{children}</p>
);
const To = ({ id, children }: { id: string; children: ReactNode }) => (
  <a href={`#${id}`} className={linkClass}>
    {children}
  </a>
);
const Chips = ({ children }: { children: ReactNode }) => (
  <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">{children}</ul>
);
/** A row told in a sentence: the chip breaks with the words around it. */
const Told = ({ id, name, children }: { id: string; name: string; children: ReactNode }) => (
  <li className="text-sm text-foreground">
    <SystemChip id={id} name={name} className="align-middle" /> {children}
  </li>
);

/**
 * The night in a few lines, for a reader with a minute. Every one is a count or a row of the lists
 * under it but "more than usual", which is there once enough weeks are recorded to say it.
 */
export function SummaryPanel({ result }: { result: RadarResult }) {
  return (
    <Panel id="short" title="The week in short" icon={ScanLine}>
      <Line title="What was read" to="read">
        <Text>{readText(result.strip)}</Text>
        {result.networks === "unread" && (
          <p className="text-sm text-warning">
            Which outlets habitually repeat each other could not be read that night, so the numbers
            of separate outlets may be too high.
          </p>
        )}
      </Line>
      <UsualLine result={result} />
      <AboveLine result={result} />
      <FirstsLine result={result} />
      <FiguresLine result={result} />
      <NewLine result={result} />
      <GapsLine result={result} />
      <p className="border-t border-border pt-3 text-xs text-muted-foreground">
        Not measured yet: how often a row here turns out to matter.
      </p>
    </Panel>
  );
}

function UsualLine({ result: { moreThanUsual: usual } }: { result: RadarResult }) {
  if (!usual) return null;
  const rows = usual.rows.slice(0, NAMED);
  return (
    <Line title="Reported more than usual" to="usual">
      {rows.length ? (
        <>
          <Chips>
            {rows.map((r) => (
              <li key={r.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <SystemChip id={r.id} name={r.name} />
                <span>
                  <Num>{r.steady}</Num>, was <Num>{rangeOf(r.usual.min, r.usual.max)}</Num> in{" "}
                  {count(r.usual.weeks, "week")}
                </span>
              </li>
            ))}
          </Chips>
          <Muted>
            Separate outlets, without those new to the counts: more than in any week compared and at
            least twice their median. {num(rows.length)} of {num(usual.over)} shown.{" "}
            <To id="usual">Reported more than usual</To>
          </Muted>
        </>
      ) : (
        <None>No system was reported more than usual this week.</None>
      )}
    </Line>
  );
}

function AboveLine({ result: { mostReported, moreThanUsual } }: { result: RadarResult }) {
  const { above, rows } = mostReported;
  const checks = new Map(rows.map((r) => [r.id, r.checks]));
  return (
    <Line title="Named by more outlets than in any of the four weeks before" to="reported">
      {above.rows.length ? (
        <>
          <AboveChips rows={above.rows} note={(r) => mainExplanation(checks.get(r.id) ?? [])} />
          <Muted>
            Outlets new to the counts are left out. {num(above.rows.length)} of {num(above.over)}{" "}
            shown, the furthest above first; with only four weeks to compare, some pass by chance.
            {moreThanUsual &&
              " It is a weaker fact than more than usual, which compares more weeks."}{" "}
            <To id="reported">Most reported</To>
          </Muted>
        </>
      ) : (
        <None>No system, once the outlets new to the counts are left out.</None>
      )}
    </Line>
  );
}

function FirstsLine({ result }: { result: RadarResult }) {
  const { firsts, rows } = result;
  const week = rows[0];
  const told = firsts.rows.filter(isStatusFirst).slice(0, TOLD);
  const more = (week?.firsts ?? 0) - told.length;
  const users = week?.users ?? 0;
  return (
    <Line title="Firsts we have read of" to="firsts">
      {told.length ? (
        <ul className="space-y-1.5">
          {told.map((r) => (
            <Told key={r.id} id={r.id} name={r.name}>
              {statusText(r)} {count(r.level.sources, "outlet")}.
            </Told>
          ))}
        </ul>
      ) : (
        <None>No first strike, delivery or production this week.</None>
      )}
      <Muted>
        {more > 0 && `${num(more)} more of these. `}
        {isUnread(result, "users")
          ? "The first foreign users could not be read in full that night. "
          : users > 0 &&
            `${count(users, `${told.length ? "more " : ""}system`)} had a first foreign user named, often long known elsewhere. `}
        <To id="firsts">Firsts</To>
      </Muted>
    </Line>
  );
}

function FiguresLine({ result: { figures, rows } }: { result: RadarResult }) {
  const [week = 0, ...before] = rows.map((r) => r.figures);
  const told = figures.rows.filter((f) => f.week === 0).slice(0, TOLD);
  const more = week - told.length;
  const earlier = before.slice(0, FIGURE_WEEKS - 1).reduce((n, w) => n + w, 0);
  return (
    <Line title="Confirmed figures in dispute or changed" to="figures">
      {told.length ? (
        <ul className="space-y-1.5">
          {told.map((f) => (
            <Told key={f.key} id={f.id} name={f.name}>
              {figureInText(f)}, {changeText(f)}. {FIGURE_STATE[f.state]}
              {f.dated ? "." : "; the report has no date and may be the older one."}
            </Told>
          ))}
        </ul>
      ) : (
        <None>
          {noFigureText("this week")} {notListedText(figures.leftOut)}
        </None>
      )}
      <Muted>
        {more > 0 && `${num(more)} more this week. `}
        {earlier > 0 &&
          `${num(earlier)}${told.length ? " more" : ""} in the ${count(FIGURE_WEEKS - 1, "week")} before. `}
        <To id="figures">Changed figures</To>
      </Muted>
    </Line>
  );
}

function NewLine({ result: { newEntries } }: { result: RadarResult }) {
  const named = newEntries.entries.slice(0, NAMED);
  const more = newEntries.over - named.length;
  return (
    <Line title="New in the catalogue" to="new">
      {named.length ? (
        <>
          <Text>
            {count(newEntries.over, "system")} named by at least {MIN_OUTLETS_ENTRY} outlets, new to
            us and not necessarily to the world:
          </Text>
          <Chips>
            {named.map((e) => (
              <li key={e.id} className="min-w-0">
                <SystemChip id={e.id} name={e.name} />
              </li>
            ))}
            {more > 0 && (
              <li>
                <a
                  href="#new"
                  className={`${linkClass} pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`}
                >
                  {num(more)} more
                </a>
              </li>
            )}
          </Chips>
        </>
      ) : (
        <None>No new entry was named by at least {MIN_OUTLETS_ENTRY} outlets.</None>
      )}
    </Line>
  );
}

function GapsLine({ result }: { result: RadarResult }) {
  const { gaps } = result;
  const led = gaps.rows.slice(0, 2);
  return (
    <Line title="Information gaps" to="missing">
      {isUnread(result, "searches") ? (
        <None>What the gap search has done could not be read that night.</None>
      ) : led.length ? (
        <Text>
          {count(gaps.over, "system")} named by at least {MIN_SOURCES} separate outlets{" "}
          {gaps.over === 1 ? "has" : "have"} no confirmed figure, led by{" "}
          {led.map((g, i) => (
            <span key={g.id}>
              {i > 0 && " and "}
              <SystemChip id={g.id} name={g.name} className="align-middle" />
            </span>
          ))}
          . <To id="missing">Information gaps</To>
        </Text>
      ) : (
        <None>
          No system named by at least {MIN_SOURCES} separate outlets is left to search for.
        </None>
      )}
    </Line>
  );
}
