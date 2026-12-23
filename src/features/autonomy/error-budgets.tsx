import { useState } from "react";
import { AUDIT_BUDGET } from "@/entities/drone/audit";
import { cn } from "@/lib/utils";
import { BoundMeter } from "@/shared/ui/bound-meter";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { DisclosureButton, DisclosureChevron } from "@/shared/ui/disclosure-row";
import { pct, pctPrecise } from "@/shared/ui/format";
import { Panel } from "@/shared/ui/primitives";
import {
  agreementRates,
  auditRates,
  chainRates,
  meterMax,
  pathRates,
  rateText,
  readerRates,
  type ErrorRate,
} from "./error-rates";
import {
  useAuditStatus,
  useControls,
  useProbeReport,
  useVerifierPaths,
} from "./use-autonomy-status";

/**
 * Every measured error rate against its budget, in one table: the result first, then the second
 * reader and the verifier's pass paths. A row opens to what it is measured against and what was left
 * out, and leads to the section with the cases.
 */

const GROUPS = [
  { id: "result", label: "What comes out" },
  { id: "reader", label: "Second reader" },
  { id: "paths", label: "Verifier paths" },
] as const;

const DETAIL: Record<NonNullable<ErrorRate["detail"]>, string> = {
  audit: "The audit",
  "second-reader": "The second reader",
  controls: "The controls, per family and language",
  "verifier-paths": "The paths, one by one",
  "known-answers": "The known answers",
};

const count = (n: number) => n.toLocaleString("en-US");

export function ErrorBudgets({ onOpen }: { onOpen: (section: string) => void }) {
  const audit = useAuditStatus();
  const controls = useControls();
  const probes = useProbeReport();
  const paths = useVerifierPaths();
  const [open, setOpen] = useState<readonly string[]>([]);

  const rates = [
    ...auditRates(audit.data),
    ...chainRates(probes.data?.summary.total),
    ...readerRates(controls.data),
    ...agreementRates(audit.data),
    ...pathRates(paths.data),
  ];
  const reads = [
    { what: "The audit", ...audit },
    { what: "The known answers", ...probes },
    { what: "The controls", ...controls },
    { what: "The verifier paths", ...paths },
  ];
  const failed = reads.filter((r) => r.error);
  const loading = reads.some((r) => !r.data && !r.error);
  const max = meterMax(rates);
  const toggle = (id: string) =>
    setOpen((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));

  const columns: readonly Column<ErrorRate>[] = [
    {
      id: "check",
      header: "Check",
      cell: (r) => (
        <DisclosureButton
          open={open.includes(r.id)}
          onToggle={() => toggle(r.id)}
          controls={open.includes(r.id) ? `rate-${r.id}` : undefined}
          className="flex items-start gap-2 rounded-sm"
        >
          <span className="flex h-5 shrink-0 items-center">
            <DisclosureChevron open={open.includes(r.id)} />
          </span>
          <span className="min-w-0">
            {r.what}
            <span className="block text-xs font-normal text-muted-foreground">{r.measuredOn}</span>
          </span>
        </DisclosureButton>
      ),
    },
    {
      id: "cases",
      header: "Cases",
      align: "right",
      cell: (r) => (
        <span className="font-mono text-sm">
          {r.of ? count(r.of) : "none"}{" "}
          <span className="block font-sans text-xs text-muted-foreground">{r.unit}</span>
        </span>
      ),
      cardCell: (r) => (
        <span className="font-mono">
          {r.of ? count(r.of) : "none"} {r.unit}
        </span>
      ),
    },
    {
      id: "wrong",
      header: "Wrong",
      align: "right",
      className: "font-mono",
      cell: (r) => (r.of ? count(r.errors) : "—"),
    },
    {
      id: "meter",
      header: `0 to ${pct(max)}, dashed at ${pct(AUDIT_BUDGET)}`,
      inCard: "line",
      className: "w-56",
      cell: (r) => (
        <BoundMeter
          rate={r.rate}
          bound={r.bound ?? r.rate ?? 0}
          budget={r.budget}
          max={max}
          over={r.state === "over"}
          short={r.state === "short" || r.state === "open"}
          label={rateText(r)}
        />
      ),
    },
    {
      id: "bound",
      header: "At most",
      align: "right",
      cell: (r) => (
        <span
          className={cn(
            "text-xs",
            r.state === "over"
              ? "text-destructive"
              : r.state === "within"
                ? "text-primary"
                : "text-muted-foreground",
          )}
        >
          {r.bound !== null && r.of > 0 && (
            <span className="font-mono text-sm">{pctPrecise(r.bound)} </span>
          )}
          {r.verdict}
        </span>
      ),
    },
    {
      id: "steers",
      header: "What it steers",
      inCard: "line",
      className: "min-w-44",
      cell: (r) => <span className="text-xs text-muted-foreground">{r.steers}</span>,
      cardCell: (r) => <span className="text-xs text-muted-foreground">Steers: {r.steers}</span>,
    },
  ];

  return (
    <Panel
      id="budgets"
      title="Error budgets"
      right={
        <span className="text-xs text-muted-foreground">
          Dot: the rate seen. Bar: to its 95% upper bound. Dashed line: the {pct(AUDIT_BUDGET)}{" "}
          budget
        </span>
      }
    >
      <div className="space-y-3">
        {failed.map((r) => (
          <p key={r.what} role="alert" className="text-sm text-destructive">
            {r.what} could not be read ({r.error}).
          </p>
        ))}
        {rates.length > 0 && (
          <DataTable
            bare
            tableFrom="5xl"
            label="Error budgets"
            columns={columns}
            rows={rates}
            sections={GROUPS.map((g) => ({
              ...g,
              rows: rates.filter((r) => r.group === g.id),
            })).filter((g) => g.rows.length)}
            rowKey={(r) => r.id}
            below={(r) =>
              open.includes(r.id) ? (
                <div
                  id={`rate-${r.id}`}
                  className="mt-2 max-w-3xl space-y-1.5 pl-6 text-xs text-muted-foreground"
                >
                  {r.explain.map((line) => (
                    <p key={line}>{line}</p>
                  ))}
                  {r.detail && (
                    <a
                      href={r.detail === "audit" ? "/audit" : `#${r.detail}`}
                      onClick={() => r.detail !== "audit" && onOpen(r.detail!)}
                      className="inline-block font-medium text-primary hover:underline"
                    >
                      {DETAIL[r.detail]} →
                    </a>
                  )}
                </div>
              ) : null
            }
          />
        )}
        {loading ? (
          <p className="text-sm text-muted-foreground">Loading the measurements…</p>
        ) : (
          rates.length === 0 &&
          failed.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Nothing measured yet: no claims audited, no controls asked and no known answers
              probed.
            </p>
          )
        )}
      </div>
    </Panel>
  );
}
