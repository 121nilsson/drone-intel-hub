import { useState } from "react";
import type { SwitchesReport } from "@/shared/contracts/switches-report";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { dateTime } from "@/shared/ui/format";
import { Panel, Tag } from "@/shared/ui/primitives";
import { useSwitches } from "./use-operations-status";

/**
 * Which autonomous loops are switched on. State only: a switch is changed in the environment, or
 * by its own button elsewhere on the page. Only what is off is in view, with since when where that
 * is recorded; everything that is on folds.
 */

interface Row {
  key: string;
  name: string;
  env: string;
  tag: string;
  tone: "success" | "warning" | "muted";
  off: boolean;
  set: boolean;
  jobs: string[];
  description: string;
  /** For a switch that is off: since when, or why nobody can say. */
  since?: string;
}

/** The environment keeps no times, so only a switch with a button has one. */
const sinceOf = (s: SwitchesReport["switches"][number]) =>
  s.button?.offBecause === "not_switched_on"
    ? s.button.changedAt
      ? `since ${dateTime(s.button.changedAt)} UTC`
      : "never switched on"
    : "by the environment, which records no time";

function toRows(report: SwitchesReport) {
  const switches: Row[] = report.switches.map((s) => ({
    key: s.name,
    name: s.name,
    env: s.env,
    tag: s.button?.offBecause === "unreadable" ? "could not be read" : s.on ? "on" : "off",
    tone: s.on ? "success" : "warning",
    off: !s.on,
    set: s.setExplicitly,
    jobs: s.jobs,
    description: s.description,
    ...(s.on || s.button?.offBecause === "unreadable" ? {} : { since: sinceOf(s) }),
  }));
  const settings: Row[] = report.settings.map((s) => ({
    key: s.name,
    name: s.name,
    env: s.env,
    tag: s.value,
    tone: s.value === "on" ? "success" : "muted",
    off: false,
    set: s.setExplicitly,
    jobs: s.jobs,
    description: s.description,
  }));
  return {
    off: switches.filter((r) => r.off),
    // Set by hand first: those differ from the code's defaults.
    on: [...switches.filter((r) => !r.off && r.set), ...switches.filter((r) => !r.off && !r.set)],
    settings,
  };
}

const columns: readonly Column<Row>[] = [
  {
    id: "name",
    header: "Switch",
    cell: (r) => (
      <>
        <span className="font-mono text-sm">{r.name}</span>
        <span className="mt-0.5 block max-w-[74ch] text-xs font-normal text-muted-foreground">
          {r.description}
        </span>
      </>
    ),
  },
  {
    id: "state",
    header: "State",
    inCard: "aside",
    className: "whitespace-nowrap",
    cell: (r) => (
      <>
        <Tag tone={r.tone} mono>
          {r.tag}
        </Tag>
        {r.since && (
          <span className="mt-1 block max-w-44 whitespace-normal text-xs text-muted-foreground">
            {r.since}
          </span>
        )}
      </>
    ),
  },
  {
    id: "origin",
    header: "Variable",
    className: "whitespace-nowrap",
    inCard: "line",
    cell: (r) => (
      <>
        <span className="font-mono text-xs">{r.env}</span>
        <span className="block text-xs text-muted-foreground">
          {r.set ? "set" : "unset, default"}
        </span>
      </>
    ),
    // The two last columns as one quiet line under the description, which is what a reader is after.
    cardCell: (r) => (
      <p className="text-xs text-muted-foreground">
        <span className="font-mono">{r.env}</span> {r.set ? "set" : "unset, default"} ·{" "}
        {r.jobs.length ? `gates ${r.jobs.join(", ")}` : "no job of its own"}
      </p>
    ),
  },
  {
    id: "jobs",
    header: "Gates",
    inCard: "none",
    className: "min-w-40",
    cell: (r) =>
      r.jobs.length ? (
        <span className="text-xs">{r.jobs.join(", ")}</span>
      ) : (
        <span className="text-xs text-muted-foreground">no job of its own</span>
      ),
  },
];

function Table({ rows, label }: { rows: Row[]; label: string }) {
  return (
    <DataTable
      bare
      tableFrom="4xl"
      label={label}
      columns={columns}
      rows={rows}
      rowKey={(r) => r.key}
    />
  );
}

function Fold({ title, rows, label }: { title: string; rows: Row[]; label: string }) {
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  return (
    <DisclosureRow
      as="div"
      className="mt-3"
      title={title}
      count={rows.length}
      open={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <Table rows={rows} label={label} />
    </DisclosureRow>
  );
}

export function SwitchesPanel({ id }: { id?: string }) {
  const { data: report, error } = useSwitches();
  const rows = report ? toRows(report) : null;
  const off = report ? report.switches.filter((s) => !s.on).length : 0;
  return (
    <Panel
      id={id}
      title="Switches"
      right={
        report ? (
          <span className="text-xs text-muted-foreground">
            {report.switches.length - off} on ·{" "}
            <span className={off ? "text-warning" : ""}>{off} off</span>
          </span>
        ) : undefined
      }
    >
      <p className="text-xs text-muted-foreground">
        A switch is read from its environment variable each time its loop runs, so changing one
        takes a restart or redeploy with the variable set (the value off turns it off; unset or
        empty keeps the default; any other value counts as on). incident_reading, identity_kind,
        junk_filter and picture_kind have a button above instead, and their variables can only turn
        them off.
      </p>
      {error && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          Switches could not be read: {error}
        </p>
      )}
      {!report && !error && <p className="mt-2 text-xs text-muted-foreground">Loading switches…</p>}
      {rows && (
        <>
          {rows.off.length > 0 ? (
            <div className="mt-3">
              <Table rows={rows.off} label="Switches that are off" />
            </div>
          ) : (
            <p className="mt-3 text-sm">Every switch is on.</p>
          )}
          <Fold title="Switches that are on" rows={rows.on} label="Switches that are on" />
          <Fold
            title="Settings that are not on/off loop switches"
            rows={rows.settings}
            label="Settings that are not on/off loop switches"
          />
        </>
      )}
    </Panel>
  );
}
