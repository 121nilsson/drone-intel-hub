import { pct } from "@/shared/ui/format";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Btn, Card, Panel, Tag } from "@/shared/ui/primitives";
import { ReviewSource } from "@/shared/ui/review-source";
import {
  fetchPendingFixtures,
  triggerDecideFixture,
} from "@/shared/infra/evaluation/evaluation.functions";
import type { PendingFixture } from "@/shared/infra/evaluation/evaluation.server";
import { TRUST_AGREEMENT, TRUST_MIN_REVIEWS } from "@/shared/infra/ingest/earned-trust";

type Listing = Awaited<ReturnType<typeof fetchPendingFixtures>>;

const expectation = (e: { semantic: string; value: number | string; unit?: string }) =>
  `${e.semantic} = ${e.value}${e.unit ? ` ${e.unit}` : ""}`;

/**
 * Test cases AI adjudication proposed and nobody has decided. The sandbox skips a fixture that is
 * not approved and nothing else reads it, so leaving one costs a test case and stops nothing. A
 * decision here also counts towards the adjudicator's right to approve its own.
 */
export function PendingFixturesPanel() {
  const [listing, setListing] = useState<Listing | "failed" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showAuto, setShowAuto] = useState(false);

  const load = useCallback(() => {
    fetchPendingFixtures()
      .then(setListing)
      .catch(() => setListing((now) => now ?? "failed"));
  }, []);
  useEffect(load, [load]);

  const decide = async (f: PendingFixture, approve: boolean) => {
    setBusy(f.id);
    try {
      const r = await triggerDecideFixture({ data: { id: f.id, version: f.version, approve } });
      if (!r.ok) toast.error("Already decided, or no database configured");
      load();
    } catch (e) {
      toast.error(`Could not save the decision: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  if (!listing) return null;
  if (listing === "failed")
    return (
      <Panel title="Test cases proposed by AI">
        <p className="text-sm text-muted-foreground">
          The proposed test cases could not be loaded.
        </p>
      </Panel>
    );
  const { trust, items, total, autoApproved, autoApprovedRecent } = listing;
  const n = trust.agreed + trust.disagreed;
  return (
    <Panel
      title={`Test cases proposed by AI · ${total} undecided`}
      right={
        <Tag
          tone={
            trust.state === "earned" ? "success" : trust.state === "distrusted" ? "danger" : "muted"
          }
          mono
        >
          {trust.state === "earned" ? "approves its own" : "left unused until approved"}
        </Tag>
      }
    >
      <p className="text-xs text-muted-foreground">
        {trust.state === "earned" ? (
          <>
            Auto-approved based on earned analyst trust ({trust.agreed}/{n} approved,{" "}
            {pct(trust.agreed / n)}). The adjudicator approves its own fixtures while at least{" "}
            {pct(TRUST_AGREEMENT)} of {TRUST_MIN_REVIEWS}+ decisions approve it, and hands them back
            if that falls.{" "}
            {autoApproved > 0 && (
              <>
                {autoApproved} auto-approved fixture{autoApproved !== 1 && "s"} can be{" "}
                <Btn variant="link" onClick={() => setShowAuto((v) => !v)}>
                  reviewed and revoked
                </Btn>
                .
              </>
            )}
          </>
        ) : (
          <>
            AI adjudication proposes the right answer for a report the heuristic and the stored
            reading disagreed on. <strong>Approve</strong> if the report states exactly that: it
            becomes a test case every rule and code change must keep passing.{" "}
            <strong>Reject</strong> if it does not. <strong>If you do nothing</strong>, the case
            stays unused: the sandbox skips it and nothing waits for it. Once {pct(TRUST_AGREEMENT)}{" "}
            of at least {TRUST_MIN_REVIEWS} decisions here are approvals, adjudication approves its
            own. So far:{" "}
            {n
              ? `${trust.agreed} approved, ${trust.disagreed} rejected (${pct(trust.agreed / n)})`
              : "no decisions"}
            .
          </>
        )}
      </p>
      {showAuto && autoApprovedRecent.length > 0 && (
        <div className="mt-3 space-y-2">
          <p className="text-xs font-medium text-muted-foreground">
            Recently auto-approved ({autoApproved} total) — reject to revoke:
          </p>
          {autoApprovedRecent.map((f) => (
            <Card key={`auto-${f.id}|${f.version}`} className="p-3 space-y-2 text-xs opacity-80">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Tag mono tone="success">
                  auto
                </Tag>
              </div>
              <ReviewSource source={f.fixture.source} text={f.fixture.text} />
              <p className="font-mono text-primary">
                {f.fixture.expect.map(expectation).join(" · ") || "—"}
              </p>
              <Btn
                variant="ghost"
                className="px-2 py-1 text-xs"
                disabled={busy === f.id}
                onClick={() => void decide(f, false)}
              >
                Revoke
              </Btn>
            </Card>
          ))}
        </div>
      )}
      {items.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">None undecided.</p>
      ) : (
        <div className="mt-3 space-y-2">
          {items.map((f) => (
            <Card key={`${f.id}|${f.version}`} className="p-3 space-y-2 text-xs">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Tag mono>{f.origin}</Tag>
              </div>
              <ReviewSource source={f.fixture.source} text={f.fixture.text} />
              <p className="font-mono text-primary">
                <span className="text-muted-foreground">The heuristic should read: </span>
                {f.fixture.expect.map(expectation).join(" · ") || "—"}
                {f.fixture.forbid?.length
                  ? ` · must not: ${f.fixture.forbid.map((x) => expectation({ ...x, value: x.value ?? "*" })).join(" · ")}`
                  : ""}
              </p>
              <div className="flex flex-wrap gap-2">
                <Btn
                  className="px-2 py-1 text-xs"
                  disabled={busy === f.id}
                  onClick={() => void decide(f, true)}
                >
                  Approve
                </Btn>
                <Btn
                  variant="ghost"
                  className="px-2 py-1 text-xs"
                  disabled={busy === f.id}
                  onClick={() => void decide(f, false)}
                >
                  Reject
                </Btn>
              </div>
            </Card>
          ))}
        </div>
      )}
    </Panel>
  );
}
