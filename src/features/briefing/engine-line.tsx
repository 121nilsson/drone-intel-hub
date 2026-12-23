import { Link } from "@tanstack/react-router";
import { ArrowRight, Workflow } from "lucide-react";
import { useEffect, useState } from "react";
import { passPathLabel } from "@/entities/drone/verifier-paths";
import { summarizeAutonomy } from "@/features/briefing/autonomy-row";
import { fetchLedgerWindowCounts } from "@/shared/infra/autonomy/ledger-window.functions";
import { fetchProbeReport } from "@/shared/infra/evaluation/probes.functions";
import { fetchHeldVerifierPaths } from "@/shared/infra/verification/verifier-paths.functions";
import { Card } from "@/shared/ui/primitives";

interface Engine {
  /** Null without a database: there is no ledger, and the line is not drawn. */
  changes: string | null;
  /** What the engine found wrong with its own work, each in a few words. */
  look: string[];
  /** One of the checks behind `look` could not be read, so an empty list does not mean none. */
  unread: boolean;
}

const plural = (n: number, one: string) =>
  `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;

async function readEngine(since: number): Promise<Engine> {
  const [ledger, probes, paths] = await Promise.allSettled([
    fetchLedgerWindowCounts({ data: { since: new Date(since).toISOString() } }),
    fetchProbeReport(),
    fetchHeldVerifierPaths(),
  ]);
  const look: string[] = [];
  let unread = probes.status === "rejected" || paths.status === "rejected";
  if (probes.status === "fulfilled" && probes.value.summary) {
    const { total, strata } = probes.value.summary;
    if ([total, ...strata].some((s) => s.status === "over" && !s.short))
      look.push("known answers above budget");
  }
  if (paths.status === "fulfilled") {
    const p = paths.value;
    if (!p.available) unread ||= p.cause === "failed";
    else if (p.switchOn)
      for (const h of p.held) look.push(`verifier path held: ${passPathLabel(h.rule)}`);
  }
  if (ledger.status === "rejected") {
    const why = ledger.reason instanceof Error ? ledger.reason.message : String(ledger.reason);
    return { changes: `the ledger could not be read: ${why}`, look, unread };
  }
  if (ledger.value.status === "no_db") return { changes: null, look, unread };
  const { applied, takenBack } = summarizeAutonomy(ledger.value.counts);
  return {
    changes: `${plural(applied, "change")}, ${takenBack.toLocaleString("en-US")} taken back`,
    look,
    unread,
  };
}

/** What the system did on its own this week, in one line; the Autonomy page has the rest. */
export function EngineLine({ since }: { since: number }) {
  const [engine, setEngine] = useState<Engine | null>(null);
  useEffect(() => {
    let live = true;
    void readEngine(since).then((e) => {
      if (live) setEngine(e);
    });
    return () => {
      live = false;
    };
  }, [since]);
  if (!engine?.changes) return null;
  const { changes, look, unread } = engine;
  return (
    <Card className="flex-row flex-wrap items-center gap-x-3 gap-y-1 px-(--panel-pad) py-3 text-[13px]">
      <Workflow className="size-4 shrink-0 text-primary" aria-hidden />
      <p role="status" className="min-w-0 flex-1 basis-60 text-muted-foreground">
        <span className="font-medium text-foreground">Engine, last 7 days:</span> {changes}
        {look.length > 0 && (
          <span className="text-warning">
            , {plural(look.length, "thing")} to look at ({look.join("; ")})
          </span>
        )}
        {!look.length && !unread && ", nothing to look at"}
        {unread && ". Not all of its checks could be read"}
      </p>
      <Link
        to="/autonomy"
        className="inline-flex items-center gap-1 font-medium text-primary underline-offset-[3px] hover:underline"
      >
        Open Autonomy <ArrowRight className="size-3.5" aria-hidden />
      </Link>
    </Card>
  );
}
