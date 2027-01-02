import { useEffect, useState, type ReactNode } from "react";
import { point, type Chart, type Form, type Point } from "@/entities/analytics/charts";
import { RECORD_LENGTH } from "@/entities/media/junk-filter";
import { MIN_DECIDED, standingFor } from "@/entities/media/people-filter";
import type {
  FilterHistory,
  PictureHistoryReport,
} from "@/shared/contracts/picture-history-report";
import type { PictureFilter, ServiceRun } from "@/shared/contracts/picture-history-repo";
import { fetchPictureHistory } from "@/shared/infra/media/media.functions";
import { Plot } from "@/shared/ui/charts/plot";
import { describe } from "@/shared/ui/charts/plot-utils";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Explain } from "@/shared/ui/explain";
import { dateTime, pct, pctPrecise } from "@/shared/ui/format";
import { Loading, Panel } from "@/shared/ui/primitives";
import { Figures, Stat } from "@/shared/ui/stat";

/**
 * How the three picture filters and the second image model have done over time: one row of charts per
 * question, one chart per filter. Every chart has a table under it with the same numbers.
 */

const mono = "font-mono text-xs tabular-nums";
const count = (n: number) => n.toLocaleString("en-US");
const of = (n: number, all: number) =>
  `${count(n)} of ${count(all)}${all ? ` (${pctPrecise(n / all)})` : ""}`;
const ms = (n: number | null) =>
  n === null ? "–" : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${n.toFixed(n < 100 ? 1 : 0)} ms`;
const percent = (n: number) => Math.round(n * 1000) / 10;

const NAME: Record<PictureFilter, string> = {
  people: "People filter",
  junk: "Junk filter",
  kind: "Kind check",
};

export function FilterCharts() {
  const [report, setReport] = useState<PictureHistoryReport>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    fetchPictureHistory().then(setReport, (e: unknown) =>
      setError(e instanceof Error ? e.message : String(e)),
    );
  }, []);
  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        The history of the filters could not be read: {error}
      </p>
    );
  if (!report) return <Loading label="Loading the charts…" />;
  return (
    <div className="space-y-4">
      <SetAside report={report} />
      <Wrong report={report} />
      <Versions report={report} />
      <Service service={report.service} />
    </div>
  );
}

/** One chart with what it says in words above it, and the value under the pointer below. */
function Small({
  title,
  says,
  form,
  unit,
  points,
  log = false,
  empty,
  events,
  until,
}: {
  title: string;
  says: ReactNode;
  form: Form;
  unit: string;
  points: Point[];
  log?: boolean;
  /** Shown instead of a chart without a value. */
  empty: string;
  events?: { at: number; label: string }[];
  until?: number | undefined;
}) {
  const [picked, setPicked] = useState<Point>();
  const chart: Chart = { id: 0, title, form, unit, basis: "", points, time: true };
  return (
    <section className="min-w-0 space-y-1.5">
      <h3 className="text-sm font-medium">{title}</h3>
      <p className="text-xs text-muted-foreground">{says}</p>
      {points.length ? (
        <>
          <Plot
            chart={chart}
            pick={setPicked}
            cursor={picked?.label}
            log={log}
            events={events}
            until={until}
          />
          <p className="min-h-8 font-mono text-xs text-muted-foreground">
            {picked ? describe(picked, unit) : `In ${unit}`}
          </p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}

const Row = ({ children }: { children: ReactNode }) => (
  <div className="grid gap-x-6 gap-y-5 lg:grid-cols-3">{children}</div>
);

function AsTable<T>({
  label,
  columns,
  rows,
  rowKey,
}: {
  label: string;
  columns: readonly Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
}) {
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  return (
    <DisclosureRow
      as="div"
      size="sm"
      title={`${label}, as a table`}
      count={rows.length}
      open={open}
      onToggle={() => setOpen(!open)}
    >
      <DataTable bare label={label} columns={columns} rows={rows} rowKey={rowKey} />
    </DisclosureRow>
  );
}

const filterColumn = <T extends { filter: PictureFilter }>(): Column<T> => ({
  id: "filter",
  header: "Filter",
  cell: (r) => NAME[r.filter],
});

// ---------------------------------------------------------------------------------------------

interface DayRow {
  day: string;
  by: Record<PictureFilter, number>;
}

function SetAside({ report }: { report: PictureHistoryReport }) {
  const days = report.filters[0]?.setAside.map((d) => d.day) ?? [];
  const rows: DayRow[] = days
    .map((day, i) => ({
      day,
      by: Object.fromEntries(
        report.filters.map((f) => [f.filter, f.setAside[i]?.pictures ?? 0]),
      ) as DayRow["by"],
    }))
    .reverse();
  return (
    <Panel title="Pictures set aside per day" contentClassName="space-y-4">
      <p className="text-sm text-muted-foreground">
        {report.from} to {report.to}, UTC. Each chart has a scale of its own. A picture two filters
        set aside counts in both, and one brought back later still counts on its day.
      </p>
      <Row>
        {report.filters.map((f) => {
          const all = f.setAside.reduce((n, d) => n + d.pictures, 0);
          return (
            <Small
              key={f.filter}
              title={NAME[f.filter]}
              says={`${count(all)} in all, ${count(f.setAside.at(-1)?.pictures ?? 0)} today so far`}
              form="column"
              unit="pictures"
              points={all ? f.setAside.map((d) => point(d.day, d.pictures)) : []}
              empty="It has set nothing aside in these days."
            />
          );
        })}
      </Row>
      <AsTable
        label="Pictures set aside per day"
        columns={[
          { id: "day", header: "Day (UTC)", className: mono, cell: (r: DayRow) => r.day },
          ...report.filters.map(({ filter }): Column<DayRow> => ({
            id: filter,
            header: NAME[filter],
            align: "right",
            className: mono,
            cell: (r) => count(r.by[filter]),
          })),
        ]}
        rows={rows}
        rowKey={(r) => r.day}
      />
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------

const STANDING_WORDS = {
  "too few to tell": "too few to tell",
  "not decided": "not proven either way",
  "within budget": "proven under the limit",
  "over budget": "proven over the limit",
} as const;

function wrongSays({ wrong, limit }: FilterHistory): string {
  const now = wrong.at(-1);
  if (!now) return `Nothing was decided in these days; ${MIN_DECIDED} decided pictures are needed.`;
  const standing = standingFor(now.flagged, now.wrong, limit);
  const needed = standing === "too few to tell" ? ` (${MIN_DECIDED} are needed)` : "";
  return `${of(now.wrong, now.flagged)} wrong, at most ${pct(now.high)} at 95 %: ${STANDING_WORDS[standing]}${needed}`;
}

type WrongRow = FilterHistory["wrong"][number] & { filter: PictureFilter; limit: number };

const wrongColumns: readonly Column<WrongRow>[] = [
  { id: "day", header: "Day (UTC)", className: mono, cell: (r) => r.day },
  filterColumn(),
  {
    id: "wrong",
    header: "Wrong of decided",
    align: "right",
    className: mono,
    cell: (r) => of(r.wrong, r.flagged),
  },
  {
    id: "range",
    header: "At least – at most, 95 %",
    align: "right",
    className: mono,
    cell: (r) => `${pct(r.low)} – ${pct(r.high)}`,
  },
  { id: "limit", header: "Limit", align: "right", className: mono, cell: (r) => pct(r.limit) },
];

function Wrong({ report }: { report: PictureHistoryReport }) {
  return (
    <Panel title="Wrongly set aside, in use" contentClassName="space-y-4">
      <p className="text-sm text-muted-foreground">
        The share that turned out to be wrong among the newest {RECORD_LENGTH} pictures that an
        analyst or the image reader has decided since the filter took them. The shaded part is what
        so few pictures leave open.
      </p>
      <Row>
        {report.filters.map((f) => {
          const limit = `Limit ${pct(f.limit)}`;
          return (
            <Small
              key={f.filter}
              title={NAME[f.filter]}
              says={wrongSays(f)}
              form="line"
              unit="%"
              points={
                f.wrong.length
                  ? [
                      ...f.wrong.map((w) =>
                        point(w.day, percent(w.wrong / w.flagged), "Wrong", {
                          n: w.flagged,
                          low: percent(w.low),
                          high: percent(w.high),
                        }),
                      ),
                      ...[...new Set([report.from, report.to])].map((day) =>
                        point(day, percent(f.limit), limit),
                      ),
                    ]
                  : []
              }
              empty="Nothing to draw in these days."
            />
          );
        })}
      </Row>
      <AsTable
        label="Wrongly set aside per day"
        columns={wrongColumns}
        rows={report.filters
          .flatMap((f) => f.wrong.map((w) => ({ ...w, filter: f.filter, limit: f.limit })))
          .sort((a, b) => b.day.localeCompare(a.day))}
        rowKey={(r) => `${r.filter} ${r.day}`}
      />
      <Explain>
        <p>
          A filter is stopped when its mistakes are proven over the limit: when all of the shaded
          part lies above the dashed line. Under {MIN_DECIDED} decided pictures nothing is proven.
        </p>
        <p>
          For the people filter and the junk filter only one set-aside picture in five is counted,
          the ones that are read at their ordinary place. The kind check counts every picture an
          analyst or the image reader has spoken of after its version was trained, also one it would
          have set aside if it had not been spoken of first.
        </p>
        <p>
          The charts count every version. The filters themselves leave out versions that were taken
          back, and the people filter judges each version by its own pictures, so the figure on its
          tab can differ from the one here.
        </p>
      </Explain>
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------

type Version = FilterHistory["versions"][number];
type VersionRow = Version & { filter: PictureFilter };

const versionColumns: readonly Column<VersionRow>[] = [
  { id: "trained", header: "Trained", className: mono, cell: (v) => dateTime(v.createdAt) },
  filterColumn(),
  { id: "version", header: "Version", align: "right", className: mono, cell: (v) => v.version },
  { id: "state", header: "State", cell: (v) => v.state.replace("_", " ") },
  {
    id: "found",
    header: "Found",
    align: "right",
    className: mono,
    cell: (v) => of(v.heldOut.caught, v.heldOut.people),
  },
  {
    id: "wrong",
    header: "Wrongly taken",
    align: "right",
    className: mono,
    cell: (v) => of(v.heldOut.wrong, v.heldOut.others),
  },
];

const rate = (n: number, all: number) => (all ? percent(n / all) : 0);

function versionSays(versions: readonly Version[]): string {
  const used = versions.filter((v) => v.state !== "refused");
  const last = used.at(-1);
  if (!last) return "No version has been taken into use in these days.";
  const refused = versions.length - used.length;
  return `Version ${last.version}: found ${of(last.heldOut.caught, last.heldOut.people)}, wrongly took ${of(last.heldOut.wrong, last.heldOut.others)}${refused ? `. ${refused} refused, not drawn` : ""}`;
}

function Versions({ report }: { report: PictureHistoryReport }) {
  return (
    <Panel title="Each version before it was used" contentClassName="space-y-4">
      <p className="text-sm text-muted-foreground">
        What a version found, and what it wrongly took, among pictures with a known answer that it
        has not learned from. Those pictures grow in number, so two versions have not had quite the
        same test. For the kind check they include pictures that analysts took off a page for
        showing another system of the same kind, which it cannot find.
      </p>
      <Row>
        {report.filters.map((f) => (
          <Small
            key={f.filter}
            title={NAME[f.filter]}
            says={versionSays(f.versions)}
            form="line"
            unit="%"
            points={f.versions
              .filter((v) => v.state !== "refused")
              .flatMap(({ createdAt, version, heldOut: h }) => [
                point(createdAt, rate(h.caught, h.people), "Found", {
                  n: h.people,
                  detail: `version ${version}`,
                }),
                point(createdAt, rate(h.wrong, h.others), "Wrongly taken", {
                  n: h.others,
                  detail: `version ${version}`,
                }),
              ])}
            empty="Nothing to draw in these days."
          />
        ))}
      </Row>
      <AsTable
        label="Versions of the filters"
        columns={versionColumns}
        rows={report.filters
          .flatMap((f) => f.versions.map((v) => ({ ...v, filter: f.filter })))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))}
        rowKey={(v) => `${v.filter} ${v.version}`}
      />
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------

const TASK: Record<string, string> = { "media:junk": NAME.junk, "media:kind": NAME.kind };

const runColumns: readonly Column<ServiceRun>[] = [
  { id: "at", header: "Run (UTC)", className: mono, cell: (r) => dateTime(r.at) },
  { id: "task", header: "For", cell: (r) => TASK[r.task] ?? r.task },
  { id: "pictures", header: "Pictures", align: "right", className: mono, cell: (r) => r.pictures },
  { id: "failed", header: "Failed", align: "right", className: mono, cell: (r) => r.failed },
  {
    id: "model",
    header: "Model",
    align: "right",
    className: mono,
    cell: (r) => ms(r.modelMedianMs),
  },
  {
    id: "answer",
    header: "Answer",
    align: "right",
    className: mono,
    cell: (r) => ms(r.answerMedianMs),
  },
  {
    id: "p95",
    header: "Slowest 5 %",
    align: "right",
    className: mono,
    cell: (r) => ms(r.answerP95Ms),
  },
  {
    id: "whole",
    header: "Whole run",
    align: "right",
    className: mono,
    cell: (r) => ms(r.wallMs),
  },
  { id: "device", header: "Runs on", cell: (r) => r.device ?? "–" },
  { id: "failure", header: "Cut short by", inCard: "line", cell: (r) => r.failure ?? "–" },
];

function Service({ service: { set, runs } }: { service: PictureHistoryReport["service"] }) {
  const last = runs.filter((r) => r.pictures).at(-1);
  const pictures = runs.reduce((n, r) => n + r.pictures, 0);
  const failed = runs.reduce((n, r) => n + r.failed, 0);
  const cut = runs.filter((r) => r.failure !== null);
  return (
    <Panel title="The second image model" contentClassName="space-y-4">
      {!runs.length ? (
        <p className="text-sm text-muted-foreground">
          {set
            ? "No run is recorded yet. The next time the junk filter or the kind check has a new picture, the charts begin."
            : "No image service is set (IMAGE_FEATURES_URL), so the filters look through the first model alone."}
        </p>
      ) : (
        <>
          {runs.at(-1)!.failure !== null && (
            <p role="status" className="text-sm text-warning">
              The last run, {dateTime(runs.at(-1)!.at)} UTC, was cut short: {runs.at(-1)!.failure}.
              The times below are from the last run that got an answer.
            </p>
          )}
          <Figures cols={4}>
            <Stat
              flat
              label="The model, per picture"
              value={ms(last?.modelMedianMs ?? null)}
              hint={`the middle one of the last run, as the service says${last?.device ? `; it runs on: ${last.device}` : ""}`}
            />
            <Stat
              flat
              label="Until the app has the answer"
              value={ms(last?.answerMedianMs ?? null)}
              hint={`the middle one of the last run; the slowest 5 % took ${ms(last?.answerP95Ms ?? null)} or more`}
            />
            <Stat
              flat
              label="Pictures"
              value={count(pictures)}
              hint={`in the latest ${count(runs.length)} runs that asked it something`}
            />
            <Stat
              flat
              label="Failures"
              value={count(failed)}
              hint={`pictures it could not do; ${count(cut.length)} ${cut.length === 1 ? "run was" : "runs were"} cut short; the table says why`}
            />
          </Figures>
          <div className="grid gap-x-6 gap-y-5 lg:grid-cols-2">
            <Small
              title="Time per picture"
              says="The middle picture of each run, on a logarithmic scale. Answer is until the app has it, and Whole run also reads the file and saves the numbers. Far above Model, the picture waited for something else. A dashed line is a run that was cut short."
              form="line"
              unit="ms"
              log
              points={runs.flatMap((r) => [
                ...(r.modelMedianMs === null ? [] : [point(r.at, r.modelMedianMs, "Model")]),
                ...(r.answerMedianMs === null ? [] : [point(r.at, r.answerMedianMs, "Answer")]),
                ...(r.pictures
                  ? [
                      point(r.at, r.wallMs / (r.pictures + r.failed), "Whole run", {
                        n: r.pictures,
                      }),
                    ]
                  : []),
              ])}
              events={cut.map((r) => ({
                at: Date.parse(r.at),
                label: `Cut short: ${r.failure}`,
              }))}
              until={Date.parse(runs.at(-1)!.at)}
              empty="No picture has been answered yet."
            />
            <Small
              title="Pictures per run"
              says="Runs without a new picture leave no bar."
              form="stack"
              unit="pictures"
              points={runs.flatMap((r) => [
                point(r.at, r.pictures, "Seen"),
                ...(failed ? [point(r.at, r.failed, "Failed")] : []),
              ])}
              empty="No picture has been asked about yet."
            />
          </div>
          <AsTable
            label="Runs of the second image model"
            columns={runColumns}
            rows={[...runs].reverse()}
            rowKey={(r) => r.run}
          />
        </>
      )}
    </Panel>
  );
}
