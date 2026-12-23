import { modelOn } from "@/entities/ops/model-name";
import type { ProviderEnvConfig, ProviderStatus } from "@/shared/contracts/ai";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { Panel } from "@/shared/ui/primitives";

function providerColumns(available: readonly string[]): Column<ProviderStatus>[] {
  const used = (p: ProviderStatus) => available.includes(p.name);
  return [
    {
      id: "priority",
      header: "Priority",
      inCard: "aside",
      cell: (p) => (
        <span className="font-mono tabular-nums text-muted-foreground">{p.priority}</span>
      ),
      cardCell: (p) => <span className="text-muted-foreground">priority {p.priority}</span>,
    },
    {
      id: "provider",
      header: "Provider",
      inCard: "title",
      cell: (p) => <span className={used(p) ? undefined : "text-muted-foreground"}>{p.name}</span>,
    },
    {
      id: "model",
      header: "Default model",
      className: "min-w-48 font-mono text-xs [overflow-wrap:anywhere]",
      cell: (p) => (
        <span className={used(p) ? undefined : "text-muted-foreground"}>
          {modelOn(p.name, p.defaultModel)}
        </span>
      ),
    },
    {
      id: "url",
      header: "Base URL",
      className: "min-w-48 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]",
      cell: (p) => p.baseUrl,
      cardCell: (p) => <span className="font-mono text-xs text-muted-foreground">{p.baseUrl}</span>,
    },
    {
      id: "key",
      header: "Key",
      cell: (p) => (
        <span className="flex flex-col gap-0.5">
          <span className="inline-flex items-center gap-2 whitespace-nowrap">
            <span
              aria-hidden
              className={
                used(p)
                  ? "size-2 rounded-full bg-primary"
                  : "size-2 rounded-full border border-muted-foreground"
              }
            />
            {used(p) ? (
              "Set"
            ) : (
              <span className="text-muted-foreground">
                {p.hasKey ? "Set, skipped by AI_SKIP_PROVIDERS" : "No key"}
              </span>
            )}
          </span>
          <span className="font-mono text-2xs text-muted-foreground">{p.keyEnv}</span>
        </span>
      ),
    },
  ];
}

/** The providers the server knows, in the order they are tried, and which of them have a key. */
export function ProvidersPanel({ env }: { env: ProviderEnvConfig | null | undefined }) {
  const r = env?.routing;
  return (
    <Panel
      id="providers"
      title="Providers"
      right={
        r && (
          <span className="text-xs text-muted-foreground">
            {r.multiProvider ? "Tried in priority order" : "Single provider"}
          </span>
        )
      }
    >
      {r ? (
        <DataTable
          bare
          label="Providers"
          cardLayout="stacked"
          tableFrom="4xl"
          columns={providerColumns(r.available)}
          rows={r.providers}
          rowKey={(p) => p.name}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          The server did not report a provider table. Check that the server environment is loaded
        </p>
      )}
    </Panel>
  );
}
