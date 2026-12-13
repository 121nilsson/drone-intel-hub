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
  const over = summary.strata.some((s) => s.status === "over" && !s.short);
  return (
    <p className="font-mono text-xs text-muted-foreground" role="status">
      <span className={over ? "text-destructive" : undefined}>{probeSentence(summary)}</span>{" "}
      <Link to="/autonomy" hash="known-answers" className="text-primary hover:underline">
        Details →
      </Link>
    </p>
  );
}
