import { useEffect, useState } from "react";
import type { ModelTariff } from "@/shared/contracts/ai-attempts";
import { useServices } from "@/shared/infra/use-services";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Panel } from "@/shared/ui/primitives";
import { modelOn } from "@/entities/ops/model-name";

/** One weight when input and output agree, as they usually do; both when they differ. */
function Weight({ r }: { r: ModelTariff }) {
  const same = r.input === r.output && r.inputSource === r.outputSource;
  if (same)
    return (
      <span className="whitespace-nowrap">
        <span className="font-mono tabular-nums">{r.input}×</span>{" "}
        <span className="text-muted-foreground">{r.inputSource}</span>
      </span>
    );
  return (
    <span className="whitespace-nowrap">
      In <span className="font-mono tabular-nums">{r.input}×</span>{" "}
      <span className="text-muted-foreground">{r.inputSource}</span>, out{" "}
      <span className="font-mono tabular-nums">{r.output}×</span>{" "}
      <span className="text-muted-foreground">{r.outputSource}</span>
    </span>
  );
}

const columns: Column<ModelTariff>[] = [
  {
    id: "model",
    header: "Model",
    cell: (r) => (
      <span className="[overflow-wrap:anywhere]">
        <span className="text-muted-foreground">{r.provider}</span>{" "}
        <span className="font-mono text-xs">{modelOn(r.provider, r.model)}</span>
      </span>
    ),
  },
  {
    id: "account",
    header: "Account",
    cell: (r) => (
      <>
        <span className="text-muted-foreground">{r.account}</span>
        {r.budgetInvalid && (
          <span role="alert" className="block text-destructive">
            Provider paused. Check the account, weekly quotas and budget settings
          </span>
        )}
      </>
    ),
  },
  {
    id: "roles",
    header: "Used as",
    cell: (r) => <span className="text-muted-foreground">{r.roles.join(", ")}</span>,
  },
  { id: "weight", header: "Weight", align: "right", cell: (r) => <Weight r={r} /> },
];

const isFree = (r: ModelTariff) => r.input === 0 && r.output === 0;

/** How much one token of each model counts against its account's weekly quota. */
export function ModelTariffs() {
  const { modelTariffs } = useServices();
  const [rows, setRows] = useState<ModelTariff[]>();
  const [failed, setFailed] = useState(false);
  const [openFree, setOpenFree] = useState(false);
  useEffect(() => {
    let active = true;
    if (modelTariffs)
      void modelTariffs().then(
        (list) => {
          if (active) setRows(list);
        },
        () => {
          if (active) setFailed(true);
        },
      );
    return () => {
      active = false;
    };
  }, [modelTariffs]);
  // A paused provider is shown even when its models are free, so its alert is never folded away.
  const shown = (r: ModelTariff) => !isFree(r) || r.budgetInvalid;
  const paid = rows?.filter(shown).sort((a, b) => b.output - a.output) ?? [];
  const free = rows?.filter((r) => !shown(r)) ?? [];
  const providersOf = (list: readonly ModelTariff[]) => [...new Set(list.map((r) => r.provider))];
  return (
    <Panel
      id="cost"
      title="Token cost"
      right={
        <span className="text-xs text-muted-foreground">
          Weight of one token against the weekly quota
        </span>
      }
    >
      <div className="space-y-3">
        <p className="max-w-3xl text-sm text-muted-foreground">
          Each provider prices its own model ids, and a missing weight counts as 1×. Free accounts
          still record raw usage, and configured limits apply to calls the server pays for
        </p>
        {!modelTariffs ? (
          <p className="text-sm text-muted-foreground">Token weights are not available here</p>
        ) : rows && rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No models are configured</p>
        ) : rows ? (
          <>
            {paid.length > 0 && (
              <DataTable
                bare
                label="Token cost"
                columns={columns}
                rows={paid}
                rowKey={(r) => r.provider + "/" + r.model}
              />
            )}
            {free.length > 0 && (
              <ul>
                <DisclosureRow
                  title={`${free.length} free ${free.length === 1 ? "model" : "models"}`}
                  meta={<span>0×</span>}
                  description={`On ${providersOf(free).join(" and ")}`}
                  open={openFree}
                  onToggle={() => setOpenFree((o) => !o)}
                >
                  <DataTable
                    bare
                    label="Free models"
                    columns={columns}
                    rows={free}
                    rowKey={(r) => r.provider + "/" + r.model}
                  />
                </DisclosureRow>
              </ul>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            {failed ? "The token weights could not be read" : "Loading token weights…"}
          </p>
        )}
      </div>
    </Panel>
  );
}
