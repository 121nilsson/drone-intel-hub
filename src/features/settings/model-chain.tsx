import { useState } from "react";
import type { AIProviderSettings, ProviderEnvConfig } from "@/shared/contracts/ai";
import { Link } from "@tanstack/react-router";
import { modelOn } from "@/entities/ops/model-name";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Panel } from "@/shared/ui/primitives";
import { cn } from "@/lib/utils";
import {
  chainFor,
  singleProviderModels,
  withChosenFirst,
  type ChainStep,
  type ExtractionTier,
} from "./settings-view";

/**
 * Which model each role asks for, and where its call goes when that call fails: one line per role,
 * the model tried first and the fallbacks after it in the order they are tried. When the model
 * choice loop has moved a pair to the front, the line shows that order, as the calls do.
 */
export function ModelChain({
  env,
  settings,
  chosen = {},
}: {
  env: ProviderEnvConfig | null | undefined;
  settings: AIProviderSettings;
  /** The pair the model choice loop puts first, per tier, when it differs from the configured one. */
  chosen?: Partial<Record<ExtractionTier, ChainStep>>;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (k: string) => setOpen((o) => (o === k ? null : k));
  const r = env?.routing;
  const tiers = env
    ? ([
        {
          key: "tier1",
          label: "Tier 1",
          chain: withChosenFirst(chainFor(env, "tier1"), chosen.tier1),
        },
        {
          key: "tier2",
          label: "Tier 2",
          chain: withChosenFirst(chainFor(env, "tier2"), chosen.tier2),
        },
      ] as const)
    : [];
  const single = env ? singleProviderModels(env) : [];
  // The provider that owns the namespaced models is the configured first, not a chosen one.
  const first = env
    ? (chainFor(env, "tier1")[0] ?? chainFor(env, "tier2")[0])?.provider
    : undefined;
  const moved = tiers.filter((t) => chosen[t.key]);
  const translators = r?.providers.filter((p) => p.hasKey).length ?? 0;

  return (
    <Panel
      id="models"
      title="Models and fallbacks"
      right={<span className="text-xs text-muted-foreground">Set in the server environment</span>}
    >
      <div className="space-y-4">
        <p className="max-w-3xl text-sm text-muted-foreground">
          {settings.heuristicFirst
            ? "The deterministic engine reads every post first, and a model is called only for what it cannot settle."
            : "A model reads every post; the deterministic engine does not run first."}{" "}
          Each role tries its first model, then the fallbacks in order when a call fails or its
          reply cannot be used.
        </p>

        <dl className="grid grid-cols-1 items-center gap-x-4 gap-y-1.5 sm:grid-cols-[6.5rem_minmax(0,1fr)] sm:gap-y-3">
          {tiers.map((t) => (
            <Role key={t.key} label={t.label}>
              {t.chain.length ? (
                <Chain steps={t.chain} />
              ) : (
                <span className="text-sm text-muted-foreground">Built-in local extraction</span>
              )}
            </Role>
          ))}
          <Role label="Translation">
            {env?.translateModel ? (
              <>
                <Step
                  step={{ provider: env.translateProvider ?? "", model: env.translateModel }}
                  first
                />
                {translators > 1 && (
                  <span className="text-xs text-muted-foreground">
                    Other providers translate with their own model
                  </span>
                )}
              </>
            ) : (
              <span className="text-sm text-muted-foreground">None</span>
            )}
          </Role>
        </dl>

        {!env || !r ? (
          <p className="text-sm text-muted-foreground">
            The server has not reported its providers yet, so the fallbacks are unknown. If this
            stays, check that the server environment is loaded
          </p>
        ) : !r.available.length ? (
          <Note tone="danger">
            No provider has a key set. Ingestion runs on the built-in local extraction engine
          </Note>
        ) : single.length ? (
          <Note>
            {single.join(" and ")} {single.length === 1 ? "exists" : "exist"} only in {first}
            &apos;s catalogue. While {first} is up {single.length === 1 ? "it is" : "they are"} what
            runs; if it goes down, {single.length === 1 ? "the tier switches" : "the tiers switch"}{" "}
            to the fallbacks above without a notice
          </Note>
        ) : null}
        {moved.length > 0 && (
          <p className="text-[13px] text-muted-foreground">
            For {moved.map((t) => t.label).join(" and ")}, the{" "}
            <Link to="/ai-performance" hash="choice" className="text-primary hover:underline">
              model choice
            </Link>{" "}
            has moved its pick ahead of the configured order. A small share of calls still tries the
            next one first, to keep measuring it
          </p>
        )}

        <ul className="space-y-2">
          {r && r.routes.length > 0 && (
            <DisclosureRow
              title="Configured order, not used for routing"
              open={open === "order"}
              onToggle={() => toggle("order")}
            >
              <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-[6.5rem_minmax(0,1fr)]">
                {r.routes.map((route) => (
                  <div key={route.tier} className="contents">
                    <dt className="text-muted-foreground">
                      {route.tier === "tier1" ? "Tier 1" : "Tier 2"}
                    </dt>
                    <dd className="m-0 font-mono">
                      {[route.primary, ...route.fallbacks].join(" → ")}
                    </dd>
                  </div>
                ))}
              </dl>
            </DisclosureRow>
          )}
          <DisclosureRow
            title="Server environment variables"
            open={open === "env"}
            onToggle={() => toggle("env")}
          >
            <div className="space-y-2 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
              {env?.baseUrl && (
                <p>
                  Base URL in use <code className="text-foreground">{env.baseUrl}</code>
                </p>
              )}
              <p>
                Set provider credentials in <code>.env</code> or <code>.env.local</code> with{" "}
                <code>{"<NAME>"}_API_KEY</code>. Each provider accepts{" "}
                <code>{"<NAME>"}_TIER1_MODEL</code>, <code>{"<NAME>"}_TIER2_MODEL</code> and{" "}
                <code>{"<NAME>"}_TRANSLATE_MODEL</code>. Choose the translation route with{" "}
                <code>TRANSLATE_PROVIDER</code> and <code>TRANSLATE_MODEL</code>.
              </p>
            </div>
          </DisclosureRow>
        </ul>
      </div>
    </Panel>
  );
}

function Role({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="mt-2 text-sm font-medium first:mt-0 sm:mt-0">{label}</dt>
      <dd className="m-0 flex min-w-0 flex-wrap items-center gap-2">{children}</dd>
    </>
  );
}

function Chain({ steps }: { steps: readonly ChainStep[] }) {
  return (
    <ol
      aria-label="Tried in this order"
      className="m-0 flex min-w-0 list-none flex-col gap-2 p-0 sm:flex-row sm:flex-wrap sm:items-center"
    >
      {steps.map((s, i) => (
        <li key={`${s.provider}/${s.model}`} className="flex min-w-0 items-center gap-2">
          {i > 0 && <span className="shrink-0 text-xs text-muted-foreground">then</span>}
          <Step step={s} first={i === 0} />
        </li>
      ))}
    </ol>
  );
}

function Step({ step, first }: { step: ChainStep; first: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex min-h-8 min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md border bg-secondary px-3 py-1 text-[13px]",
        first ? "border-primary/40" : "border-border",
      )}
    >
      {(first || step.provider) && (
        <span className="inline-flex max-w-full items-center gap-2 text-muted-foreground">
          {first && <span aria-hidden className="size-2 shrink-0 rounded-full bg-primary" />}
          {step.provider}
        </span>
      )}
      <span
        className={cn(
          "min-w-0 font-mono text-xs [overflow-wrap:anywhere]",
          !first && "text-muted-foreground",
        )}
      >
        {modelOn(step.provider, step.model)}
      </span>
      {first && <span className="sr-only">(tried first)</span>}
    </span>
  );
}

function Note({ children, tone }: { children: React.ReactNode; tone?: "danger" }) {
  return (
    <p
      className={cn(
        "flex gap-3 rounded-md bg-secondary px-4 py-3 text-[13px] text-muted-foreground",
        tone === "danger" && "text-foreground",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "mt-1.5 size-2 shrink-0 rounded-full",
          tone === "danger" ? "bg-destructive" : "bg-warning",
        )}
      />
      <span>{children}</span>
    </p>
  );
}
