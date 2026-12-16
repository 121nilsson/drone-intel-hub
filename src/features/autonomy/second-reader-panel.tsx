import { BudgetPanel } from "./budget-panel";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { useDrones, useServices } from "@/shared/infra/use-services";
import { readerObjects } from "@/entities/drone/claim-review";
import { readerOpposes } from "@/entities/drone/entailment-verdict";
import type { TokenUsageToday } from "@/shared/contracts/verification";
import { Btn, Card, CardGrid, Panel, Tag } from "@/shared/ui/primitives";
import { Stat } from "./stat";
import { Explain } from "./explain";

/**
 * The second reader (plan §4.3, step 5): what an independent model said about the claims the
 * deterministic checks left uncertain, and what it spent. Its "supported" confirms a claim only
 * where its injected controls earn it a vote (reader-vote.ts); the panel says so.
 */

const k = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : `${n}`);

export function SecondReaderPanel() {
  const svc = useServices();
  const drones = useDrones();
  const [usage, setUsage] = useState<TokenUsageToday | null>(null);
  const [busy, setBusy] = useState(false);

  const counts = useMemo(() => {
    // "unsupported" here is every way the reader opposed a claim: contradicted, not found, and the
    // legacy verdict that never said which.
    const c = { supported: 0, unsupported: 0, uncertain: 0, objected: 0 };
    for (const d of drones)
      for (const s of d.specs)
        for (const claim of s.claims) {
          const verdict = claim.entailment?.verdict;
          if (!verdict) continue;
          if (readerObjects(claim)) c.objected++;
          c[
            verdict === "supported"
              ? "supported"
              : readerOpposes(verdict)
                ? "unsupported"
                : "uncertain"
          ]++;
        }
    return c;
  }, [drones]);
  const read = counts.supported + counts.unsupported + counts.uncertain;

  const { verification } = svc;
  const loadUsage = useCallback(() => {
    verification
      .tokenUsageToday()
      .then(setUsage)
      .catch(() => {});
  }, [verification]);
  useEffect(() => {
    loadUsage();
  }, [loadUsage]);

  const run = async () => {
    setBusy(true);
    try {
      const r = await svc.verification.runSecondReader();
      if (r.ran)
        toast.success(
          `Read ${r.posts} post(s), ${r.claims} claim(s): ${r.supported} supported, ${r.unsupported} unsupported, ${r.uncertain} uncertain. ${r.deferred} post(s) left (${r.reason}).`,
        );
      else toast.message(`Not run: ${r.reason}.`);
      loadUsage();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title="Second reader"
      right={
        <div className="flex items-center gap-2">
          <Tag tone="muted" mono>
            votes and objections where controls allow
          </Tag>
          {svc.verificationOnServer && (
            <Btn size="sm" onClick={run} disabled={busy}>
              {busy ? "Reading…" : "Run now"}
            </Btn>
          )}
        </div>
      }
    >
      <p className="text-xs text-muted-foreground">
        A model that extracted none of a post&apos;s claims reads the post and says whether it
        states each claim the checks above left uncertain. It confirms or objects only where the
        controls below earn it a vote.
      </p>
      <div className="mt-2">
        <Explain>
          <p>
            It is not shown the extractor&apos;s quote, and it must point at the passage it relied
            on; a passage the post does not contain makes its answer uncertain. It runs hourly
            within the daily token ceiling.
          </p>
          <p>
            Where its injected controls keep false supports (altered figure, wrong system) within 5
            % for the claim&apos;s attribute family and language, a &quot;supported&quot; confirms
            the claim in consensus. Where its true controls keep false objections within 5 %, a
            &quot;contradicted&quot; that quotes the post takes the claim out of the count; the
            claim stays shown. A &quot;not found&quot; never does.
          </p>
          <p>
            Each claim it confirms, objects to or stops acting on is in the{" "}
            <Link to="/ledger" className="underline">
              ledger
            </Link>
            ; the strata and the reasons are in the controls panel. The{" "}
            <Link to="/audit" className="underline">
              Audit
            </Link>{" "}
            page is an optional spot check.
          </p>
        </Explain>
      </div>
      {!svc.verificationOnServer ? (
        <p className="mt-3 text-xs text-muted-foreground">
          Runs on the server; this catalogue has no server database.
        </p>
      ) : (
        <CardGrid cols={3} className="mt-4">
          <Stat
            label="Catalogue readings"
            value={`${read}`}
            hint={`${counts.supported} supported · ${counts.unsupported} unsupported · ${counts.uncertain} uncertain · ${counts.objected} objected, not counted`}
          />
          <Stat
            label="Shared input today"
            value={usage ? `${k(usage.input)} / ${k(usage.ceiling.input)}` : "—"}
            hint="Raw tokens for verification, controls, identity, jury and relevance"
          />
          <Stat
            label="Shared output today"
            value={usage ? `${k(usage.output)} / ${k(usage.ceiling.output)}` : "—"}
            hint="a reasoning model's thinking counts here"
          />
        </CardGrid>
      )}
      <BudgetPanel />
    </Panel>
  );
}
