import { useEffect, useState } from "react";
import type { SwitchesReport } from "@/shared/contracts/switches-report";
import { fetchSwitches } from "@/shared/infra/autonomy/switches.functions";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Panel, Tag } from "@/shared/ui/primitives";

/**
 * Which autonomous loops are switched on. State only: the owner changes a switch in the
 * environment, and no control here can.
 */

interface Row {
  key: string;
  name: string;
  env: string;
  tag: string;
  tone: "success" | "warning" | "muted";
  off: boolean;
  origin: string;
  jobs: string[];
  description: string;
}

function toRows(report: SwitchesReport): Row[] {
  const switches: Row[] = report.switches.map((s) => ({
    key: s.name,
    name: s.name,
    env: s.env,
    tag: s.on ? "on" : "off",
    tone: s.on ? "success" : "warning",
    off: !s.on,
    origin: s.setExplicitly ? `set by ${s.env}` : "default",
    jobs: s.jobs,
    description: s.description,
  }));
  const settings: Row[] = report.settings.map((s) => ({
    key: s.name,
    name: s.name,
    env: s.env,
    tag: s.value,
    tone: s.value === "on" ? "success" : "muted",
    off: false,
    origin: s.setExplicitly ? `set by ${s.env}` : "default",
    jobs: s.jobs,
    description: s.description,
  }));
  return [...switches.filter((r) => r.off), ...switches.filter((r) => !r.off), ...settings];
}

function SwitchRow({ r }: { r: Row }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="space-y-1 py-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium">{r.name}</span>
        <Tag tone={r.tone} mono>
          {r.tag}
        </Tag>
        <span className="text-xs text-muted-foreground">{r.origin}</span>
        {r.jobs.length > 0 && (
          <span className="min-w-0 text-xs text-muted-foreground">Gates: {r.jobs.join(", ")}</span>
        )}
      </div>
      <DisclosureRow
        as="div"
        size="sm"
        title="Description"
        open={open}
        onToggle={() => setOpen((o) => !o)}
      >
        <p className="break-words text-xs text-muted-foreground">{r.description}</p>
        <p className="mt-1 font-mono text-[11px] text-muted-foreground">{r.env}</p>
      </DisclosureRow>
    </li>
  );
}

export function SwitchesPanel() {
  const [report, setReport] = useState<SwitchesReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchSwitches().then(
      (r) => {
        if (!cancelled) setReport(r);
      },
      (e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const rows = report ? toRows(report) : [];
  const split = report ? report.switches.length : 0;
  const off = report ? report.switches.filter((s) => !s.on).length : 0;
  return (
    <Panel
      title="Autonomy switches"
      right={
        report ? (
          <Tag tone={off > 0 ? "warning" : "success"} mono>
            {split - off} on · {off} off
          </Tag>
        ) : undefined
      }
    >
      <p className="text-xs text-muted-foreground">
        A switch is read from its environment variable each time its loop runs, so changing one
        takes a restart or redeploy with the variable set (the value off turns it off; unset or
        empty keeps the default; any other value counts as on). This page only shows state.
      </p>
      {error && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          Switches could not be read: {error}
        </p>
      )}
      {!report && !error && <p className="mt-2 text-xs text-muted-foreground">Loading switches…</p>}
      {report && (
        <>
          <ul className="mt-2 divide-y divide-border border-t border-border">
            {rows.slice(0, split).map((r) => (
              <SwitchRow key={r.key} r={r} />
            ))}
          </ul>
          <h4 className="mt-3 text-xs font-medium">Settings that are not on/off loop switches</h4>
          <ul className="mt-1 divide-y divide-border border-t border-border">
            {rows.slice(split).map((r) => (
              <SwitchRow key={r.key} r={r} />
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}
