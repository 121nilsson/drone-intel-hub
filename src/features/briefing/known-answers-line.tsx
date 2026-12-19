import { ArrowRight, Info, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { probeSentence, type ProbeSummary } from "@/shared/infra/evaluation/probe-strata";
import { fetchProbeReport } from "@/shared/infra/evaluation/probes.functions";

/**
 * One line on how often the chain gets a known answer wrong (evaluation:probes), linked to the
 * Autonomy page's panel. Drawn only once a probe has run; a failed read is not drawn either, since
 * the briefing's subject is the catalogue, and the Autonomy page says what went wrong.
 */
export function KnownAnswersLine() {
  const [summary, setSummary] = useState<ProbeSummary | null>(null);
  useEffect(() => {
    let live = true;
    fetchProbeReport()
      .then((r) => {
        if (live) setSummary(r.summary);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  if (!summary || summary.total.checks === 0) return null;
  const over = [summary.total, ...summary.strata].some((s) => s.status === "over" && !s.short);
  const Icon = over ? TriangleAlert : Info;
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center gap-2 rounded-md border p-3 text-[13px]",
        over ? "border-warning/30 bg-warning/10 text-warning" : "bg-muted text-muted-foreground",
      )}
    >
      <div className="flex flex-1 basis-96 items-start gap-2">
        <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div>
          <p className="font-semibold">{over ? "Known answers above budget" : "Known answers"}</p>
          <p className="text-foreground">{probeSentence(summary)}</p>
        </div>
      </div>
      <Link
        to="/autonomy"
        hash="known-answers"
        className="ml-auto inline-flex items-center gap-1 font-medium hover:underline"
      >
        Details <ArrowRight className="size-3.5" aria-hidden />
      </Link>
    </div>
  );
}
