import { Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import {
  FINDS_PER_EXTRA_WRONG,
  MAX_TRADED_WRONG,
  MIN_DECIDED,
  SET_ASIDE_ERROR_BUDGET,
  type HeldOutResult,
} from "@/entities/media/people-filter";
import type { PeopleFilterReport } from "@/shared/contracts/image-library";
import type {
  FilterRun,
  FilterVersion,
  FilterVersionState,
} from "@/shared/contracts/people-filter-repo";
import {
  fetchPeopleFilter,
  reinstatePeopleFilterVersion,
  undoPeopleFilterVersion,
} from "@/shared/infra/media/media.functions";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { Explain } from "@/shared/ui/explain";
import { bytes, dateTime, pct, pctPrecise } from "@/shared/ui/format";
import { Loading, Panel, Sparkline, Tag } from "@/shared/ui/primitives";
import { Figures, Stat } from "@/shared/ui/stat";
import { TakeBack } from "@/shared/ui/take-back";

const mono = "font-mono text-xs tabular-nums";
const count = (n: number) => n.toLocaleString("en-US");
const of = (n: number, all: number) => `${count(n)} of ${count(all)}`;
const share = (n: number, all: number) => (all ? ` (${pctPrecise(n / all)})` : "");
const ms = (n: number | null) =>
  n === null ? "–" : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`;

const STATE: Record<FilterVersionState, { label: string; tone: "success" | "warning" | "muted" }> =
  {
    acting: { label: "Acting", tone: "success" },
    replaced: { label: "Replaced", tone: "muted" },
    refused: { label: "Refused", tone: "muted" },
    stopped: { label: "Stopped", tone: "warning" },
    taken_back: { label: "Taken back", tone: "warning" },
  };

const versionColumns = (onDone: () => void): readonly Column<FilterVersion>[] => [
  { id: "version", header: "Version", className: mono, width: "5rem", cell: (v) => v.version },
  {
    id: "state",
    header: "State",
    width: "7rem",
    cell: (v) => <Tag tone={STATE[v.state].tone}>{STATE[v.state].label}</Tag>,
  },
  {
    id: "trained",
    header: "Trained",
    className: mono,
    width: "9rem",
    cell: (v) => dateTime(v.createdAt),
  },
  {
    id: "learned",
    header: "Learned from",
    className: mono,
    width: "9rem",
    cell: (v) => `${v.learned.people} people, ${v.learned.others} others`,
  },
  {
    id: "found",
    header: "People found",
    className: mono,
    width: "8rem",
    cell: (v) => of(v.heldOut.caught, v.heldOut.people),
  },
  {
    id: "wrong",
    header: "Wrongly set aside",
    className: mono,
    width: "9rem",
    cell: (v) => of(v.heldOut.wrong, v.heldOut.others),
  },
  { id: "why", header: "Why", className: "text-xs", inCard: "line", cell: (v) => v.reason },
  {
    id: "use",
    header: "Use",
    width: "11rem",
    cell: (v) =>
      v.state === "acting" || v.state === "refused" ? null : (
        <TakeBack
          label="Put back in use"
          failed="Not changed"
          question={`Let version ${v.version} act instead of the one acting now?`}
          taken="In use."
          run={() => reinstatePeopleFilterVersion({ data: { version: v.version } })}
          onDone={onDone}
        />
      ),
  },
];

const runColumns: readonly Column<FilterRun>[] = [
  { id: "at", header: "Run (UTC)", className: mono, cell: (r) => dateTime(r.at) },
  {
    id: "pictures",
    header: "Pictures",
    align: "right",
    className: mono,
    cell: (r) => (r.failed ? `${r.pictures}, ${r.failed} failed` : r.pictures),
  },
  { id: "aside", header: "Set aside", align: "right", className: mono, cell: (r) => r.setAside },
  {
    id: "median",
    header: "Per picture",
    align: "right",
    className: mono,
    cell: (r) => ms(r.medianMs),
  },
  { id: "p95", header: "Slowest 5 %", align: "right", className: mono, cell: (r) => ms(r.p95Ms) },
  { id: "load", header: "Start", align: "right", className: mono, cell: (r) => ms(r.loadMs) },
  { id: "cpu", header: "CPU time", align: "right", className: mono, cell: (r) => ms(r.cpuMs) },
  {
    id: "share",
    header: "Of one core",
    align: "right",
    className: mono,
    cell: (r) => (r.wallMs ? pct(r.cpuMs / r.wallMs) : "–"),
  },
  { id: "memory", header: "Memory", align: "right", className: mono, cell: (r) => bytes(r.memory) },
];

const STANDING_WORDS = {
  "too few to tell": "Too few to tell yet",
  "not decided": "Not proven either way yet",
  "within budget": "Proven within the budget",
  "over budget": "Over the budget: the version is stopped at its next run",
} as const;

export function FilterReport() {
  const [report, setReport] = useState<PeopleFilterReport>();
  const [error, setError] = useState<string>();
  const load = useCallback(() => {
    fetchPeopleFilter().then(setReport, (e: unknown) =>
      setError(e instanceof Error ? e.message : String(e)),
    );
  }, []);
  useEffect(load, [load]);
  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        The people filter could not be read: {error}
      </p>
    );
  if (!report) return <Loading label="Loading the people filter…" />;
  return (
    <div className="space-y-4">
      <Quality report={report} onDone={load} />
      <Cost report={report} />
      <Panel title="Versions">
        <DataTable
          bare
          label="Versions of the people filter"
          columns={versionColumns(load)}
          rows={report.versions}
          rowKey={(v) => String(v.version)}
        />
      </Panel>
    </div>
  );
}

const heldOutWords = (h: HeldOutResult) =>
  `${of(h.hardwareWrong, h.hardware)} pictures of a system or a part of one`;

function Quality({ report, onDone }: { report: PeopleFilterReport; onDone: () => void }) {
  const { current, field } = report;
  const previous = report.goesBackTo;
  return (
    <Panel title="How well it does" contentClassName="space-y-4">
      <p className="text-sm">
        {report.acting ? (
          <>
            Version {current?.version} is acting and has{" "}
            <span className="font-mono">{report.setAside}</span> pictures set aside now.
          </>
        ) : (
          <span className="text-destructive">Nothing is set aside: {report.reason}.</span>
        )}
        {report.modelMissing && (
          <span className="text-destructive">
            {" "}
            New pictures are not seen: {report.modelMissing}.
          </span>
        )}
      </p>
      {current && field && (
        <Figures cols={4}>
          <Stat
            flat
            label="People found, before use"
            value={`${of(current.heldOut.caught, current.heldOut.people)}${share(current.heldOut.caught, current.heldOut.people)}`}
            hint="pictures of people among those no version has learned from"
          />
          <Stat
            flat
            label="Wrongly set aside, before use"
            value={`${of(current.heldOut.wrong, current.heldOut.others)}${share(current.heldOut.wrong, current.heldOut.others)}`}
            hint={`other pictures it called people; ${heldOutWords(current.heldOut)}`}
          />
          <Stat
            flat
            label="Wrong in use"
            value={`${of(field.wrong, field.flagged)}${share(field.wrong, field.flagged)}`}
            hint={
              <>
                of the set-aside pictures read at their ordinary place, one in five;{" "}
                {field.hardwareWrong} showed a system or a part of one.{" "}
                {field.bound !== null && field.flagged >= MIN_DECIDED
                  ? `At most ${pct(field.bound)} at 95 %. `
                  : ""}
                {STANDING_WORDS[field.standing]}. Over {pct(SET_ASIDE_ERROR_BUDGET)} stops it.
              </>
            }
          />
          <Stat
            flat
            label="Missed in use"
            value={`${of(field.missed, field.passed)}${share(field.missed, field.passed)}`}
            hint="of the pictures it let through, one in five, that the reader has read since"
          />
        </Figures>
      )}
      {report.acting && (
        <p className="text-sm">
          See for yourself:{" "}
          <Link to="/images" search={{ view: "missed" }} className="text-primary hover:underline">
            the pictures of people it misses
          </Link>{" "}
          and{" "}
          <Link to="/images" search={{ view: "wrong" }} className="text-primary hover:underline">
            the others it takes for people
          </Link>
          .
        </p>
      )}
      <Figures cols={3}>
        <Stat
          flat
          label="Brought back as a system"
          value={report.broughtBack}
          hint="set-aside pictures nobody had read; each teaches the next version"
        />
        <Stat
          flat
          label="New answers since the last training"
          value={of(report.newAnswers.since, report.newAnswers.needed)}
          hint="at 50, or at 10 of your own (system, people or a link), the next night trains a version"
        />
        <Stat
          flat
          label="Not seen by the model yet"
          value={count(report.waiting.open + report.waiting.known)}
          hint={`${count(report.waiting.open)} nobody has read; ${count(report.waiting.known)} already read or marked`}
        />
      </Figures>
      {report.acting && current && (
        <TakeBack
          key={current.version}
          label={previous ? `Go back to version ${previous}` : "Take it out of use"}
          failed="Not changed"
          question={
            previous
              ? `Take version ${current.version} out of use? Version ${previous} acts again.`
              : "Take the acting version out of use? No picture is set aside until a better one is trained or a version below is put back in use, and those set aside now are back."
          }
          taken="Taken out of use."
          run={() => undoPeopleFilterVersion({ data: { version: current.version } })}
          onDone={onDone}
        />
      )}
      <Explain>
        <p>
          A small image model on this machine turns each stored picture into 512 numbers, and the
          filter tells from them whether it is a picture of people. A picture it sets aside is
          listed apart on the systems' pages, is no system's card picture and is read last. It is
          never deleted, and the reader's answer or your mark decides over the filter at once.
        </p>
        <p>
          One set-aside picture in five is read at its ordinary place, so its mistakes keep being
          counted. When the reader's answers prove more than one in ten wrong, the version stops by
          itself and everything it set aside is back.
        </p>
        <p>
          It learns from the image reader's answers, from what you mark as a system or people and
          from your links, never from its own. One picture in five is kept out of every training. A
          new version acts only when it finds at least as many pictures of people among those as the
          acting one and gets no more of the others wrong. One mistake more is accepted for every{" "}
          {FINDS_PER_EXTRA_WRONG} more it finds, up to {pct(MAX_TRADED_WRONG)} of the others, but
          never against a version that was stopped or taken out of use.
        </p>
      </Explain>
    </Panel>
  );
}

function Cost({ report }: { report: PeopleFilterReport }) {
  const worked = report.runs.filter((r) => r.pictures > 0);
  const last = worked[0];
  const oldestFirst = [...worked].reverse();
  const pictures = worked.reduce((n, r) => n + r.pictures, 0);
  const cpu = worked.reduce((n, r) => n + r.cpuMs, 0);
  return (
    <Panel title="What it costs" contentClassName="space-y-4">
      {!last ? (
        <p className="text-sm text-muted-foreground">The model has not run yet.</p>
      ) : (
        <>
          <Figures cols={4}>
            <Stat
              flat
              label="Time per picture"
              value={
                <span className="flex flex-wrap items-center gap-2">
                  {ms(last.medianMs)}
                  <Sparkline values={oldestFirst.map((r) => r.medianMs ?? 0)} width={72} />
                </span>
              }
              hint={`the middle one of the last run; the slowest 5 % took ${ms(last.p95Ms)} or more`}
            />
            <Stat
              flat
              label="Processor used"
              value={last.wallMs ? pct(last.cpuMs / last.wallMs) : "–"}
              hint={`of one core during the last run; it rests to stay under ${last.cpuPercent} %, at the lowest priority`}
            />
            <Stat
              flat
              label="CPU time per picture"
              value={ms(cpu / pictures)}
              hint={`start of the model included, over ${pictures.toLocaleString("en-US")} pictures in the latest runs`}
            />
            <Stat
              flat
              label="Memory"
              value={bytes(last.memory)}
              hint={`held only while a run lasts; the last took ${ms(last.wallMs)}, ${ms(last.loadMs)} of it to start`}
            />
          </Figures>
          <DataTable
            bare
            label="Latest runs of the image model"
            columns={runColumns}
            rows={worked.slice(0, 12)}
            rowKey={(r) => r.run}
          />
        </>
      )}
      <p className="text-xs text-muted-foreground">
        Model: <span className="font-mono">{report.model}</span>
      </p>
    </Panel>
  );
}
