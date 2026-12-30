import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { useDrones, useServices } from "@/shared/infra/use-services";
import { readerCounts } from "./reader-counts";
import { SplitBar } from "./split-bar";
import type { OutputBudget } from "@/shared/contracts/ai-budget";
import { shortCount } from "@/shared/ui/format";
import { Btn, Panel } from "@/shared/ui/primitives";
import { Figures, Stat } from "@/shared/ui/stat";
import { Explain } from "@/shared/ui/explain";

/**
 * The second reader (plan §4.3, step 5): what an independent model said about the claims the
 * deterministic checks left uncertain, and what it spent. Its "supported" confirms a claim only
 * where its injected controls earn it a vote (reader-vote.ts); the panel says so.
 */

export function SecondReaderPanel() {
  const svc = useServices();
  const drones = useDrones();
  const [usage, setUsage] = useState<OutputBudget | null>(null);
  const [busy, setBusy] = useState(false);

  const counts = useMemo(() => readerCounts(drones), [drones]);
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
        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground">Votes where controls allow</span>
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
        states each claim the deterministic checks left uncertain. It confirms or objects only where
        the controls earn it a vote.
      </p>
      <div className="mt-2 mb-4">
        <Explain>
          <p>
            It is not shown the extractor&apos;s quote, and it must point at the passage it relied
            on; a passage the post does not contain makes its answer uncertain. It runs hourly
            within the readers&apos; output tokens for the day.
          </p>
          <p>
            Where its injected controls keep false supports (altered figure, wrong system) within 5
            % for the claim&apos;s attribute family and language, a &quot;supported&quot; confirms
            the claim in consensus, except one whose value is no property of the system (an order, a
            plan, one flight) and, for now, one whose sentence names another system and not this
            one. Where its true controls keep false objections within 5 %, a
            &quot;contradicted&quot; that quotes the post takes the claim out of the count; the
            claim stays shown. A &quot;not found&quot; never does.
          </p>
          <p>
            It reads the values the checks verified last. One it contradicts, quoting the post, is
            held as unconfirmed where its record on known answers allows; that record is in the
            controls panel, and each hold can be taken back in the ledger.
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
        <Figures cols={2}>
          <Stat
            flat
            label="Readings of the catalogue"
            value={read.toLocaleString("en-US")}
            hint={
              <>
                <SplitBar
                  className="my-1.5 max-w-sm"
                  label="What the second reader said"
                  parts={[
                    { n: counts.supported, label: "supported", tone: "primary" },
                    { n: counts.unsupported, label: "unsupported", tone: "muted" },
                    { n: counts.uncertain, label: "uncertain", tone: "faint" },
                  ]}
                />
                {counts.supported} supported · {counts.unsupported} unsupported · {counts.uncertain}{" "}
                uncertain · {counts.objected} objected, not counted · {counts.held} verified values
                held as unconfirmed
              </>
            }
          />

          <Stat
            flat
            label="Output today"
            value={usage ? `${shortCount(usage.used)} of ${shortCount(usage.ceiling)}` : "—"}
            hint={
              usage?.kind === "share"
                ? "weighted tokens on the account with a weekly quota, shared with its controls, the challenger, the jury and the relevance reader; other providers go on when it is used"
                : "raw tokens, shared with its controls, the challenger, the system review, the jury and the relevance reader"
            }
          />
        </Figures>
      )}
      <Link
        to="/ai-performance"
        className="mt-4 inline-block text-xs font-medium text-primary hover:underline"
      >
        What each provider has left →
      </Link>
    </Panel>
  );
}
