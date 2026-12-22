import { buttonClass } from "@/shared/ui/button-class";
import { useServices } from "@/shared/infra/use-services";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { PageFigures, PageTitle, Panel } from "@/shared/ui/primitives";
import { DensityToggle } from "@/shared/ui/density";
import { ThresholdScale } from "@/shared/ui/confidence";
import { SectionNav } from "@/shared/ui/section-nav";
import { ThemeChoice } from "@/shared/ui/theme";
import type { AIProviderSettings, ProviderEnvConfig, ProviderStatus } from "@/shared/contracts/ai";
import { ModelChain } from "./model-chain";
import { ModelRoutePanel } from "./model-route-panel";
import { useModelRouteReport } from "./use-model-route-report";
import { ModelTariffs } from "./model-tariffs";
import { modelOn, type ChainStep, type ExtractionTier } from "./settings-view";
import type { ModelRouteReport } from "@/shared/contracts/model-route-report";

const SECTIONS = [
  { id: "appearance", label: "Appearance" },
  { id: "models", label: "Models and fallbacks" },
  { id: "thresholds", label: "Extraction thresholds" },
  { id: "providers", label: "Providers" },
  { id: "cost", label: "Token cost" },
  { id: "choice", label: "Model choice" },
] as const;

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

function Providers({ env }: { env: ProviderEnvConfig | null | undefined }) {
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

const THRESHOLDS: { key: keyof AIProviderSettings; label: string; does: string }[] = [
  {
    key: "autoDiscardThreshold",
    label: "Auto-discard below",
    does: "Under it, a post is dropped",
  },
  {
    key: "escalationThreshold",
    label: "Escalate below",
    does: "Under it, tier 2 reads the post again before anything is decided",
  },
  {
    key: "autoMergeThreshold",
    label: "Auto-merge from",
    does: "From it, a post that matches a catalogued system merges into it",
  },
  {
    key: "autoPromoteThreshold",
    label: "Auto-promote from",
    does: "From it, a post with a name no system has becomes a new system",
  },
];

function Thresholds({ settings }: { settings: AIProviderSettings }) {
  return (
    <Panel
      id="thresholds"
      title="Extraction thresholds"
      right={
        <span className="text-xs text-muted-foreground">
          Used by the scheduled sync and manual intake
        </span>
      }
    >
      <div className="space-y-5">
        <p className="max-w-3xl text-sm text-muted-foreground">
          Each post gets a confidence from 0 to 1 when it is read. Where it lands decides what
          happens next; anything not dropped, merged or added stays in the intake queue
        </p>
        <ThresholdScale
          label="Confidence thresholds that route an extracted post"
          stops={[
            { at: settings.autoDiscardThreshold, label: "dropped below" },
            { at: settings.escalationThreshold, label: "tier 2 below" },
            { at: settings.autoMergeThreshold, label: "merge from" },
            { at: settings.autoPromoteThreshold, label: "new from" },
          ]}
        />
        <DataTable
          bare
          label="Extraction thresholds"
          cardLayout="stacked"
          rows={THRESHOLDS}
          rowKey={(t) => t.key}
          columns={[
            { id: "label", header: "Threshold", cell: (t) => t.label },
            {
              id: "does",
              header: "What it does",
              inCard: "line",
              cell: (t) => <span className="text-muted-foreground">{t.does}</span>,
            },
            {
              id: "value",
              header: "Value",
              inCard: "aside",
              align: "right",
              cell: (t) => (
                <span className="font-mono tabular-nums">{String(settings[t.key])}</span>
              ),
            },
          ]}
        />
      </div>
    </Panel>
  );
}

/** Per tier, the pair the model choice loop tries first when that is not the configured one. */
function chosenFirst(report: ModelRouteReport | null): Partial<Record<ExtractionTier, ChainStep>> {
  const out: Partial<Record<ExtractionTier, ChainStep>> = {};
  if (!report?.enabled) return out;
  for (const t of report.tiers) {
    const c = t.candidates.find((x) => x.first && !x.configured);
    if (c && (t.tier === "tier1" || t.tier === "tier2"))
      out[t.tier] = { provider: c.provider, model: c.model };
  }
  return out;
}

export function SettingsPage() {
  const { settings, providerEnv } = useServices();
  const route = useModelRouteReport();
  const r = providerEnv?.routing;
  return (
    <div className="mx-auto w-full max-w-6xl space-y-5">
      <PageTitle
        subtitle="Your display, and what the server is set to: which models read a post, when a reading is trusted, and what each one costs"
        aside={
          <PageFigures
            items={[
              ...(r
                ? [
                    {
                      label: "Providers in use",
                      value: (
                        <>
                          {r.available.length}{" "}
                          <span className="text-sm text-muted-foreground">
                            of {r.providers.length}
                          </span>
                        </>
                      ),
                    },
                  ]
                : []),
              ...(route.report
                ? [
                    {
                      label: "Model order",
                      value: (
                        <span className="font-sans">
                          {route.report.enabled ? "System chooses" : "As configured"}
                        </span>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        }
      >
        Settings
      </PageTitle>
      <SectionNav sections={SECTIONS} label="Settings sections" />
      <Panel
        id="appearance"
        title="Appearance"
        right={<span className="text-xs text-muted-foreground">Saved in this browser</span>}
        contentClassName="flex flex-wrap gap-x-16 gap-y-5"
      >
        <div className="space-y-2">
          <h3 className="text-sm text-muted-foreground">Density</h3>
          <DensityToggle />
        </div>
        <div className="space-y-2">
          <h3 className="text-sm text-muted-foreground">Theme</h3>
          <ThemeChoice />
        </div>
        <a
          href="/design-system"
          className={buttonClass({ variant: "link", className: "self-end" })}
        >
          Design system →
        </a>
      </Panel>
      <ModelChain env={providerEnv} settings={settings} chosen={chosenFirst(route.report)} />
      <Thresholds settings={settings} />
      <Providers env={providerEnv} />
      <ModelTariffs />
      <ModelRoutePanel {...route} />
    </div>
  );
}
