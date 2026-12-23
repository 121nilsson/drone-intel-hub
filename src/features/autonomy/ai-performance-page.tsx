import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { useServices } from "@/shared/infra/use-services";
import type { PerformanceDays, PerformanceReport } from "@/shared/contracts/ai-performance";
import type { ModelRouteReport } from "@/shared/contracts/model-route-report";
import { dateTime } from "@/shared/ui/format";
import { Btn, Loading, PageTitle, Segmented } from "@/shared/ui/primitives";
import { SectionNav } from "@/shared/ui/section-nav";
import { AttemptPanel } from "./performance/attempt-panel";
import { ModelRoutePanel } from "./performance/model-route-panel";
import { ModelTariffs } from "./performance/model-tariffs";
import { ProvidersPanel } from "./performance/providers-panel";
import { Weekly } from "./performance/weekly";
import { Traffic } from "./performance/traffic";
import { Quality } from "./performance/quality";

const SECTIONS = [
  { id: "budgets", label: "Weekly budget" },
  { id: "traffic", label: "Traffic" },
  { id: "quality", label: "Quality and cost" },
  { id: "choice", label: "Model choice" },
  { id: "models", label: "Model performance" },
  { id: "cost", label: "Token cost" },
  { id: "providers", label: "Providers" },
] as const;

/**
 * The one place for what the AI providers and models have left, how they answer, what their work is
 * worth and which one is tried first. The models each role asks for are on Settings; what the
 * tokens went to is on Operations.
 */
export function AiPerformancePage() {
  const { aiPerformance, modelRouteReport, providerEnv } = useServices();
  const [days, setDays] = useState<PerformanceDays>(7);
  const [report, setReport] = useState<PerformanceReport>();
  const [route, setRoute] = useState<ModelRouteReport>();
  const [refresh, setRefresh] = useState(0);
  const [failed, setFailed] = useState(false);
  const [routeFailed, setRouteFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      if (!active) return;
      setBusy(true);
      try {
        const result = await aiPerformance(days);
        if (active) {
          setReport(result);
          setFailed(false);
        }
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) {
          setBusy(false);
          timer = setTimeout(load, 60000);
        }
      }
    };
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [aiPerformance, days, refresh]);
  useEffect(() => {
    let active = true;
    void modelRouteReport().then(
      (r) => {
        if (active) {
          setRoute(r);
          setRouteFailed(null);
        }
      },
      (e: unknown) => {
        if (active) setRouteFailed(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      active = false;
    };
  }, [modelRouteReport, refresh]);
  return (
    <div className="min-w-0 space-y-5 [--panel-scroll-offset:calc(var(--app-header-height)+56px)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle subtitle="What each provider has left, how the models answer, what a verified result costs and which model is tried first.">
          AI performance &amp; budget
        </PageTitle>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label="Traffic window"
            value={String(days)}
            onChange={(s) => setDays(Number(s) as PerformanceDays)}
            options={["7", "14", "30"].map((value) => ({ value, label: value + " days" }))}
          />
          <Btn variant="ghost" size="sm" disabled={busy} onClick={() => setRefresh((n) => n + 1)}>
            <RefreshCw className="size-3" />
            Refresh
          </Btn>
        </div>
      </div>
      <div className="flex flex-wrap justify-between gap-3 text-xs text-muted-foreground">
        <span>
          {report
            ? "Budget and traffic · " +
              dateTime(new Date(report.asOf).toISOString()) +
              " UTC · updates every minute"
            : "Budget and traffic"}
        </span>
        <div className="flex gap-4 text-primary">
          <Link to="/settings" hash="models">
            Models and fallbacks →
          </Link>
          <Link to="/operations" hash="cost">
            What the tokens went to →
          </Link>
        </div>
      </div>
      <SectionNav sections={SECTIONS} label="Sections of the AI performance page" />
      {failed && (
        <p role="alert" className="text-destructive">
          Could not refresh performance data. {report && "Showing the last successful snapshot."}
        </p>
      )}
      {!report && !failed && <Loading label="Loading AI performance…" />}
      {report && (
        <>
          <Weekly report={report} />
          {report.available ? (
            <Traffic report={report} />
          ) : (
            <p id="traffic">Attempt history requires PostgreSQL.</p>
          )}
        </>
      )}
      {route && <Quality report={route} />}
      <ModelRoutePanel report={route ?? null} error={routeFailed} />
      {route && (
        <p className="text-xs text-muted-foreground">
          Quality and model choice were read {dateTime(route.generatedAt)} UTC. Use Refresh to
          recalculate.
        </p>
      )}
      <AttemptPanel id="models" />
      <ModelTariffs />
      <ProvidersPanel env={providerEnv} />
    </div>
  );
}
