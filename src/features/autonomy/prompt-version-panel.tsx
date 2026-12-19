import { useMemo } from "react";
import {
  verificationByPromptVersion,
  type PromptVerificationRow,
} from "@/entities/drone/verification-coverage";
import { useAttached, useDrones } from "@/shared/infra/use-services";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { pct } from "@/shared/ui/format";
import { Loading, Panel } from "@/shared/ui/primitives";
import { SplitBar } from "./split-bar";

/**
 * How the verifier judged the claims each prompt version produced. A prompt change is judged here
 * by what the verifier later said about its claims, so the shares are over every claim the version
 * produced, not only the checked ones.
 */

/** Under this many claims a version's shares are shown, faded, and not worth comparing. */
const FEW = 20;

/** Newest prompt version first by its number; "unknown" (before lineage) last. */
const versionNumber = (v: string) => {
  const m = /(\d+)$/.exec(v);
  return m ? Number(m[1]) : -1;
};

const share = (n: number, total: number) => (total === 0 ? "—" : pct(n / total));

const columns: readonly Column<PromptVerificationRow>[] = [
  {
    id: "promptVersion",
    header: "Prompt version",
    cell: (r) => <span className="font-mono">{r.promptVersion}</span>,
  },
  { id: "claims", header: "Claims", cell: (r) => r.total, align: "right", className: "font-mono" },
  {
    id: "split",
    header: "Verified, uncertain, rejected",
    cell: (r) => (
      <SplitBar
        className={r.total < FEW ? "min-w-32 opacity-50" : "min-w-32"}
        label={`${r.promptVersion}${r.total < FEW ? ", too few to compare" : ""}`}
        parts={[
          { n: r.verified, label: "verified", tone: "primary" },
          { n: r.uncertain, label: "uncertain", tone: "faint" },
          { n: r.rejected, label: "rejected", tone: "danger" },
        ]}
      />
    ),
  },
  {
    id: "verified",
    header: "Verified",
    cell: (r) => share(r.verified, r.total),
    align: "right",
    className: "font-mono",
  },
  {
    id: "uncertain",
    header: "Uncertain",
    cell: (r) => share(r.uncertain, r.total),
    align: "right",
    className: "font-mono",
  },
  {
    id: "rejected",
    header: "Rejected",
    cell: (r) => share(r.rejected, r.total),
    align: "right",
    className: "font-mono",
  },
];

export function PromptVersionPanel() {
  const drones = useDrones();
  const attached = useAttached();
  const rows = useMemo(
    () =>
      verificationByPromptVersion(drones).sort(
        (a, b) => versionNumber(b.promptVersion) - versionNumber(a.promptVersion),
      ),
    [drones],
  );

  return (
    <Panel
      title="Verified share by prompt version"
      right={
        <span className="text-xs text-muted-foreground">
          {rows.length} version{rows.length === 1 ? "" : "s"}, newest first
        </span>
      }
    >
      <p className="text-xs text-muted-foreground">
        Shares are over every machine-extracted claim a version produced, checked or not. Claims
        written before lineage was recorded appear as &quot;unknown&quot;.
      </p>
      <div className="mt-3">
        {!attached ? (
          <Loading />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No machine-extracted claims yet.</p>
        ) : (
          <DataTable
            bare
            label="Verified share by prompt version"
            columns={columns}
            rows={rows}
            rowKey={(r) => r.promptVersion}
          />
        )}
      </div>
    </Panel>
  );
}
