import { Link } from "@tanstack/react-router";
import { useServices } from "@/shared/infra/use-services";
import { buttonClass } from "@/shared/ui/button-class";
import { DensityToggle } from "@/shared/ui/density";
import { PageFigures, PageTitle, Panel } from "@/shared/ui/primitives";
import { SectionNav } from "@/shared/ui/section-nav";
import { ThemeChoice } from "@/shared/ui/theme";
import { ModelChain } from "./model-chain";
import { chosenFirst } from "./settings-view";
import { Thresholds } from "./thresholds";
import { useModelRouteReport } from "./use-model-route-report";
import { Version } from "./version";

const SECTIONS = [
  { id: "appearance", label: "Appearance" },
  { id: "models", label: "Models and fallbacks" },
  { id: "thresholds", label: "Extraction thresholds" },
  { id: "version", label: "Version" },
] as const;

export function SettingsPage() {
  const { settings, providerEnv } = useServices();
  const route = useModelRouteReport();
  const r = providerEnv?.routing;
  return (
    <div className="mx-auto w-full max-w-6xl space-y-5">
      <PageTitle
        subtitle={
          <>
            Your display, and what the server is set to: which models read a post and when a reading
            is trusted. The providers, what a token costs and how the models compare are under{" "}
            <Link to="/ai-performance" className="text-primary hover:underline">
              AI performance
            </Link>
          </>
        }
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
      <Version />
    </div>
  );
}
