import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { useServices } from "@/shared/infra/use-services";
import type { PerformanceDays, PerformanceReport } from "@/shared/contracts/ai-performance";
import type { ModelRouteReport } from "@/shared/contracts/model-route-report";
import { dateTime } from "@/shared/ui/format";
import { Btn, Loading, PageTitle, Segmented } from "@/shared/ui/primitives";
import { Weekly } from "./performance/weekly";
import { Traffic } from "./performance/traffic";
import { Quality } from "./performance/quality";

export function AiPerformancePage() {
  const { aiPerformance, modelRouteReport } = useServices();
  const [days, setDays] = useState<PerformanceDays>(7);
  const [report, setReport] = useState<PerformanceReport>();
  const [route, setRoute] = useState<ModelRouteReport>();
  const [refresh, setRefresh] = useState(0);
  const [failed, setFailed] = useState(false);
  const [routeFailed, setRouteFailed] = useState(false);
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
          setRouteFailed(false);
        }
      },
      () => {
        if (active) setRouteFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [modelRouteReport, refresh]);
  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle subtitle="Account limits, model response times and the cost of verified results.">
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
          <Link to="/settings">Model settings →</Link>
          <Link to="/operations" hash="cost">
            Detailed usage →
          </Link>
        </div>
      </div>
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
            <p>Attempt history requires PostgreSQL.</p>
          )}
        </>
      )}
      {routeFailed && <p role="alert">Could not refresh extraction comparisons.</p>}
      {route && (
        <>
          <Quality report={route} />
          <p className="text-xs text-muted-foreground">
            Extraction comparison updated {dateTime(route.generatedAt)} UTC. Use Refresh to
            recalculate.
          </p>
        </>
      )}
    </div>
  );
}
