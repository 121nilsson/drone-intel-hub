import { useEffect, useState } from "react";
import type { ModelTariff } from "@/shared/contracts/ai-attempts";
import { useServices } from "@/shared/infra/use-services";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { Panel } from "@/shared/ui/primitives";

const columns: Column<ModelTariff>[] = [
  {
    id: "model",
    header: "Provider / model",
    cell: (r) => (
      <span className="font-mono break-all">
        {r.provider} / {r.model}
      </span>
    ),
  },
  {
    id: "account",
    header: "Account",
    cell: (r) => (
      <>
        {r.account}
        {r.budgetInvalid && (
          <span role="alert" className="block text-accent">
            Provider paused. Check account, weekly quotas and budget settings.
          </span>
        )}
      </>
    ),
  },
  { id: "roles", header: "Roles", cell: (r) => r.roles.join(", ") },
  ...(["input", "output"] as const).map((direction) => ({
    id: direction,
    header: direction === "input" ? "Input" : "Output",
    cell: (r: ModelTariff) => (
      <span className="whitespace-nowrap font-mono">
        {r[direction]}×{" "}
        <span className="text-muted-foreground">
          ({r[direction === "input" ? "inputSource" : "outputSource"]})
        </span>
      </span>
    ),
  })),
];
export function ModelTariffs() {
  const { modelTariffs } = useServices();
  const [rows, setRows] = useState<ModelTariff[]>();
  const [failed, setFailed] = useState(false);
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
  return (
    <Panel title="Model token multipliers">
      <p className="mb-3 text-xs text-muted-foreground">
        Each provider prices its own model IDs. Missing factors use 1×. Free accounts still record
        raw usage. Configured limits apply to server-funded calls.
      </p>
      {rows ? (
        <DataTable
          bare
          label="Model token multipliers"
          columns={columns}
          rows={rows}
          rowKey={(r) => r.provider + "/" + r.model}
        />
      ) : (
        <p>{failed ? "Could not load multipliers." : "Loading multipliers…"}</p>
      )}
    </Panel>
  );
}
