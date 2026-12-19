import { Cpu, Palette, Server, SlidersHorizontal } from "lucide-react";
import { buttonClass } from "@/shared/ui/button-class";
import { ModelTariffs } from "./model-tariffs";
import type { ReactNode } from "react";
import { useServices } from "@/shared/infra/use-services";
import { DataTable, type Column } from "@/shared/ui/data-table";
import { PageTitle, Panel, Tag } from "@/shared/ui/primitives";
import { DensityToggle } from "@/shared/ui/density";
import { ThresholdScale } from "@/shared/ui/confidence";
import { ThemeToggle } from "@/shared/ui/theme";
import { ModelRoutePanel } from "./model-route-panel";
import type { AIProviderSettings, ProviderEnvConfig, ProviderStatus } from "@/shared/contracts/ai";

/** A model id like `nvidia/nemotron-3-super-120b-a12b` or `meta/muse-glimmer-30b` is namespaced to
 * one provider's catalogue and does not exist on the others. Bare ids (`gpt-4o`, `mistral-large`)
 * are ambiguous, so only a namespace is treated as evidence. */
function isNamespaced(model: string): boolean {
  return /^[a-z0-9_-]+\//i.test(model.trim());
}

function providerColumns(available: readonly string[]): Column<ProviderStatus>[] {
  return [
    {
      id: "provider",
      header: "Provider",
      className: "font-mono text-xs",
      cell: (p) => (
        <>
          <span
            className={available.includes(p.name) ? "text-foreground" : "text-muted-foreground"}
          >
            {p.name}
          </span>
          <div className="text-2xs text-muted-foreground">priority {p.priority}</div>
        </>
      ),
    },
    {
      id: "url",
      header: "Base URL",
      className: "break-all font-mono text-2xs text-muted-foreground",
      cell: (p) => p.baseUrl,
    },
    {
      id: "model",
      header: "Default model",
      className: "break-all font-mono text-2xs",
      cell: (p) => p.defaultModel,
    },
    {
      id: "key",
      header: "Credential",
      cell: (p) =>
        p.hasKey ? (
          <Tag tone="accent" title={`Key present in ${p.keyEnv}`}>
            {p.keyEnv} set
          </Tag>
        ) : (
          <Tag title={`Set ${p.keyEnv} on the server to enable`}>no key</Tag>
        ),
    },
  ];
}

/**
 * Which providers the server actually loaded, and what each will answer with.
 *
 * The fields above show the model ids the app *asks for*; this shows the providers that will be
 * *asked*. Those are different things, and the gap between them is where a fallback silently
 * costs latency, so it is stated rather than left for the operator to infer.
 */
function ProviderRouting({ env }: { env: ProviderEnvConfig | null | undefined }) {
  const r = env?.routing;
  if (!env || !r) {
    return (
      <Panel icon={Server} title="Providers">
        <p className="text-xs text-muted-foreground">
          The server did not report a provider table. Check that the server environment is loaded.
        </p>
      </Panel>
    );
  }

  const requested = [
    { key: "tier1", label: "Tier 1", model: env.tier1Model },
    { key: "tier2", label: "Tier 2", model: env.tier2Model },
  ].filter((x): x is { key: "tier1" | "tier2"; label: string; model: string } => !!x.model);

  // The chain is priority order, and the FIRST provider is handed the configured model verbatim.
  // Every provider after it is handed its own resolved model for that tier, so a fallback is a
  // real second attempt rather than a replay of an id that provider cannot resolve.
  const chain = r.providers.filter((p) => r.available.includes(p.name));
  const fallbacksFor = (tier: "tier1" | "tier2") =>
    chain.slice(1).map((p) => ({ name: p.name, model: p[`${tier}Model`] }));

  // What is still worth knowing: a namespaced configured model is only served by whichever
  // provider owns it. When that provider is unavailable the tier silently runs on a different
  // model, which changes extraction quality without anything looking broken.
  const drift = requested.filter((x) => isNamespaced(x.model) && fallbacksFor(x.key).length > 0);

  return (
    <Panel
      icon={Server}
      title="Providers"
      right={
        <Tag tone={r.multiProvider ? "accent" : "default"}>
          {r.multiProvider ? `multi-provider · ${r.strategy}` : "single provider"}
        </Tag>
      }
    >
      <div className="space-y-4">
        <DataTable
          bare
          label="Providers"
          columns={providerColumns(r.available)}
          rows={r.providers}
          rowKey={(p) => p.name}
        />

        <div className="space-y-2 border-t border-border pt-3 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
          <h3 className="font-medium text-foreground">Model routing</h3>
          {requested.map((x) => {
            const fb = fallbacksFor(x.key);
            return (
              <div key={x.key}>
                <p>
                  {x.label} requests <span className="text-foreground">{x.model}</span>
                  {chain.length > 0 && (
                    <>
                      {" "}
                      — first tried on <span className="text-foreground">{chain[0]!.name}</span>
                    </>
                  )}
                </p>
                {fb.length > 0 && (
                  <p className="pl-3">
                    if unavailable:{" "}
                    {fb.map((f, i) => (
                      <span key={f.name}>
                        {i > 0 && " · "}
                        {f.name} → <span className="text-foreground">{f.model}</span>
                      </span>
                    ))}
                  </p>
                )}
              </div>
            );
          })}
          {env.translateModel && (
            <div>
              <p>
                Translation uses <span className="text-foreground">{env.translateModel}</span>
                {env.translateProvider && (
                  <>
                    {" "}
                    — first tried on{" "}
                    <span className="text-foreground">{env.translateProvider}</span>
                  </>
                )}
              </p>
              <p className="pl-3">
                set with TRANSLATE_PROVIDER and TRANSLATE_MODEL; every other provider translates
                with its own {"<NAME>"}_TRANSLATE_MODEL
              </p>
            </div>
          )}
          {r.routes.map((route) => (
            <p key={route.tier}>
              {route.tier} configured order (not used for routing): {route.primary}
              {route.fallbacks.length ? ` → ${route.fallbacks.join(" → ")}` : ""}
            </p>
          ))}
        </div>

        {drift.length > 0 && (
          <p className="border-l-2 border-accent/60 pl-3 text-xs text-muted-foreground">
            {drift.map((x) => x.model).join(" and ")}{" "}
            {drift.length === 1 ? "is namespaced" : "are namespaced"} to a single provider&apos;s
            catalogue, so only {chain[0]?.name ?? "the first provider"} can serve{" "}
            {drift.length === 1 ? "it" : "them"}. While that provider is up{" "}
            {drift.length === 1 ? "this model" : "these models"} {drift.length === 1 ? "is" : "are"}{" "}
            what runs; if it goes down, {drift.length === 1 ? "the tier" : "the tiers"} quietly{" "}
            {drift.length === 1 ? "switches" : "switch"} to the fallback models above.
          </p>
        )}
        {!r.available.length && (
          <p className="border-l-2 border-destructive/60 pl-3 text-xs text-muted-foreground">
            No provider has a key set. Ingestion is running on the built-in local extraction engine.
          </p>
        )}
      </div>
    </Panel>
  );
}

/** One labelled fact. Values are monospace because they are ids, URLs and numbers. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[6rem_minmax(0,1fr)] items-baseline gap-3 py-2.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 font-mono text-xs leading-relaxed text-foreground [overflow-wrap:anywhere]">
        {children}
      </dd>
    </div>
  );
}

const THRESHOLDS: { key: keyof AIProviderSettings; label: string; meaning: string }[] = [
  {
    key: "escalationThreshold",
    label: "Escalate below",
    meaning: "confidence that sends a post to tier 2",
  },
  {
    key: "autoMergeThreshold",
    label: "Auto-merge above",
    meaning: "confidence that merges into an existing system",
  },
  {
    key: "autoPromoteThreshold",
    label: "Auto-promote above",
    meaning: "confidence that adds a new, uniquely named system",
  },
  {
    key: "autoDiscardThreshold",
    label: "Auto-discard below",
    meaning: "confidence under which a post is dropped",
  },
];

export function SettingsPage() {
  const { settings, aiConfigured, providerEnv } = useServices();
  return (
    <div className="mx-auto w-full max-w-6xl space-y-5">
      <PageTitle subtitle="Adjust your display and inspect the server configuration.">
        Settings
      </PageTitle>
      <Panel
        icon={Palette}
        title="Appearance"
        right={<span className="text-xs text-muted-foreground">Saved in this browser</span>}
        contentClassName="grid gap-5 sm:grid-cols-2"
      >
        <div className="space-y-2">
          <h3 className="text-sm font-medium">Display density</h3>
          <DensityToggle className="flex flex-wrap" />
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-medium">Theme</h3>
          <ThemeToggle className={buttonClass({ variant: "ghost" })} />
        </div>
      </Panel>
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel
          icon={Cpu}
          title="Inference"
          right={
            <Tag tone={aiConfigured ? "accent" : "default"}>
              {aiConfigured ? "provider key set" : "local engine only"}
            </Tag>
          }
        >
          <dl className="divide-y divide-border">
            <Fact label="Tier 1">{providerEnv?.tier1Model ?? "built-in local extraction"}</Fact>
            <Fact label="Tier 2">{providerEnv?.tier2Model ?? "built-in local extraction"}</Fact>
            <Fact label="Translation">
              {providerEnv?.translateModel ?? "none"}
              {providerEnv?.translateProvider ? ` · ${providerEnv.translateProvider}` : ""}
            </Fact>
            <Fact label="Base URL">{providerEnv?.baseUrl ?? "none"}</Fact>
            <Fact label="Local first">
              {settings.heuristicFirst
                ? "the deterministic engine runs before any AI call, to save quota"
                : "AI runs on every post"}
            </Fact>
          </dl>
          <details className="mt-3 border-t border-border pt-3 text-xs">
            <summary className="cursor-pointer font-medium">Server environment variables</summary>
            <p className="mt-2 leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
              Set provider credentials in <code>.env</code> or <code>.env.local</code> with{" "}
              <code>{"<NAME>"}_API_KEY</code>. Each provider accepts{" "}
              <code>{"<NAME>"}_TIER1_MODEL</code>, <code>{"<NAME>"}_TIER2_MODEL</code> and{" "}
              <code>{"<NAME>"}_TRANSLATE_MODEL</code>. Choose the translation route with{" "}
              <code>TRANSLATE_PROVIDER</code> and <code>TRANSLATE_MODEL</code>.
            </p>
          </details>
        </Panel>
        <Panel icon={SlidersHorizontal} title="Extraction thresholds">
          <dl className="divide-y divide-border">
            {THRESHOLDS.map((t) => (
              <div key={t.key} className="flex items-baseline justify-between gap-4 py-2.5">
                <dt className="text-sm font-medium">
                  {t.label}
                  <span className="block text-xs font-normal text-muted-foreground">
                    {t.meaning}
                  </span>
                </dt>
                <dd className="font-mono text-sm tabular-nums">{String(settings[t.key])}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-4 border-t border-border pt-4">
            <ThresholdScale
              label="Confidence thresholds that route an extracted post"
              stops={[
                { at: settings.autoDiscardThreshold, label: "discard" },
                { at: settings.escalationThreshold, label: "tier 2" },
                { at: settings.autoMergeThreshold, label: "merge" },
                { at: settings.autoPromoteThreshold, label: "new" },
              ]}
            />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            These defaults apply to scheduled sync and manual intake.
          </p>
        </Panel>
      </div>
      <ProviderRouting env={providerEnv} />
      <ModelTariffs />
      <ModelRoutePanel />
    </div>
  );
}
