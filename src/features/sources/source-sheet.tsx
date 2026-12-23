import type { ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { reenable, silenceNotice } from "@/entities/source/health";
import { MIN_JUDGED, MIN_RECORD } from "@/entities/source/outlet-record";
import { sampleDispatch } from "@/entities/source/seed";
import type { MonitoredSource } from "@/entities/source/types";
import { RECENT_POST_DAYS } from "@/shared/contracts/store";
import type { EchoNetworksView } from "@/shared/infra/sources/echo-network.functions";
import { useServices } from "@/shared/infra/use-services";
import { ContextChart } from "@/shared/ui/charts/context-chart";
import { pct } from "@/shared/ui/format";
import { ExternalSourceLink } from "@/shared/ui/links";
import { Btn, Eyebrow, Tag } from "@/shared/ui/primitives";
import { TimeAgo } from "@/shared/ui/time-ago";
import { DiscoveredNote } from "./discovered-note";
import { EchoBar, EchoNetworkDetail } from "./echo-network-panel";
import { LastPost, Relevant, StatusTag } from "./source-cells";
import type { SourceFacts, SourceWeight } from "./source-facts";
import { SourceProfileFields } from "./source-profile-fields";
import { brokenText } from "./source-text";
import type { Counts, SourceYield } from "./sources-yield";

/** One source: what it is, what it gave, what its word weighs, and everything one can do with it. */
export function SourceSheet({
  facts,
  counts,
  echo,
  loadedPosts,
  busy,
  onSync,
  onClose,
}: {
  /** The opened source; undefined closes the sheet. */
  facts: SourceFacts | undefined;
  counts: Counts | null;
  echo: { view: EchoNetworksView | null; error: string | null };
  /** How many posts the weight is read from. */
  loadedPosts: number;
  busy: string | null;
  onSync: (s: MonitoredSource) => Promise<void>;
  onClose: () => void;
}) {
  return (
    <Sheet open={!!facts} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full sm:max-w-lg">
        {facts && (
          <>
            <SheetTitle className="pr-10 [overflow-wrap:anywhere]">{facts.s.name}</SheetTitle>
            <SheetDescription className="mt-1 flex flex-wrap items-center gap-1.5">
              <Tag tone="primary">{facts.s.platform}</Tag>
              <Tag>{facts.s.domain}</Tag>
              <StatusTag standing={facts.standing} counting={!counts} />
            </SheetDescription>
            <div className="mt-4 space-y-5 text-sm">
              <About f={facts} />
              <Actions s={facts.s} busy={busy} onSync={onSync} onClose={onClose} />
              <Section title="Who is speaking">
                <SourceProfileFields s={facts.s} />
              </Section>
              <Given f={facts} counts={counts} />
              {facts.weight && <WeightSection w={facts.weight} loadedPosts={loadedPosts} />}
              <Echo f={facts} echo={echo} />
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 space-y-1.5">
      <Eyebrow as="h3">{title}</Eyebrow>
      {children}
    </section>
  );
}

function About({ f: { s, standing } }: { f: SourceFacts }) {
  const silence = silenceNotice(s);
  return (
    <div className="min-w-0 space-y-1.5">
      {/^https?:\/\//i.test(s.handle) ? (
        <ExternalSourceLink href={s.handle} className="flex font-mono text-xs" />
      ) : (
        <p className="font-mono text-xs break-all text-muted-foreground">{s.handle}</p>
      )}
      {s.notes && <p className="text-muted-foreground">{s.notes}</p>}
      <DiscoveredNote s={s} />
      {standing.status === "broken" && (
        <p className="text-destructive">
          {brokenText(standing)}.{standing.next && ` ${standing.next}.`}
        </p>
      )}
      {standing.status === "disabled" && (
        <p className="text-muted-foreground">
          {standing.reason}.{s.lastError && ` Its last fetch failed: ${s.lastError}.`}
        </p>
      )}
      {silence && <p className="text-warning">{silence}.</p>}
      <p className="text-xs text-muted-foreground">
        {s.lastFetched ? (
          <>
            Last fetched <TimeAgo iso={s.lastFetched} />
          </>
        ) : (
          "Not fetched yet"
        )}
      </p>
    </div>
  );
}

function Actions({
  s,
  busy,
  onSync,
  onClose,
}: {
  s: MonitoredSource;
  busy: string | null;
  onSync: (s: MonitoredSource) => Promise<void>;
  onClose: () => void;
}) {
  const svc = useServices();
  const nav = useNavigate();
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2.5">
        <Switch
          checked={s.autoSync !== false}
          onCheckedChange={(checked) =>
            svc.sources.update(
              s.id,
              checked ? reenable() : { autoSync: false, pausedUntil: undefined },
            )
          }
        />
        Fetch on schedule
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Btn disabled={!!busy} onClick={() => void onSync(s)}>
          {busy === s.id ? "Syncing…" : "Sync now"}
        </Btn>
        <Btn
          variant="ghost"
          title="Opens Intake with an example post for this source's domain"
          onClick={() =>
            nav({ to: "/intake", search: { draft: sampleDispatch(s.domain), source: s.name } })
          }
        >
          Sample
        </Btn>
        <Btn
          variant="danger"
          onClick={() => {
            // Undo restores the exact pre-removal snapshot; nothing else depended on the
            // source between remove and undo in normal analyst reaction time.
            svc.sources.remove(s.id);
            onClose();
            toast("Source removed", {
              description: s.name,
              action: { label: "Undo", onClick: () => svc.sources.add(s) },
            });
          }}
        >
          Remove
        </Btn>
      </div>
    </div>
  );
}

const POSTS: readonly [keyof SourceYield, string][] = [
  ["stored", "Stored"],
  ["recent", `Last ${RECENT_POST_DAYS} days`],
  ["analysed", "Relevant, analysed"],
  ["queued", "With a name in the queue"],
  ["filtered", "Not about drones"],
  ["duplicates", "Repeats of a stored story"],
  ["waiting", "Waiting for analysis"],
  ["failed", "Failed"],
];

function Given({ f, counts }: { f: SourceFacts; counts: Counts | null }) {
  const { y, confirmed } = f;
  return (
    <Section
      title={!counts || counts.basis === "archive" ? "What it gave" : "What it gave, loaded posts"}
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
        <Fact label="Confirmed figures">
          {confirmed.figures}
          {confirmed.figures > 0 && (
            <span className="text-muted-foreground">
              {" "}
              on {confirmed.systems} {confirmed.systems === 1 ? "system" : "systems"}
            </span>
          )}
        </Fact>
        <Fact label="Share relevant">
          <Relevant f={f} />
        </Fact>
        <Fact label="Last new post">
          <LastPost f={f} counts={counts} />
        </Fact>
        {y &&
          POSTS.filter(([key]) => key === "stored" || y[key]).map(([key, label]) => (
            <Fact key={key} label={label}>
              {y[key]?.toLocaleString("en-US")}
            </Fact>
          ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        A confirmed figure is a measure of a system (range, speed, weight) read in a post of this
        source, which a check, an analyst or a voting second reader vouches for. The share relevant
        is of the posts the relevance filter decided on; repeats and waiting posts are left out.
      </p>
    </Section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{children}</dd>
    </div>
  );
}

function WeightSection({ w, loadedPosts }: { w: SourceWeight; loadedPosts: number }) {
  const { record: r, accuracy: a } = w;
  return (
    <Section title="Weight">
      <p>
        <span className="font-mono">{w.value.toFixed(2)}</span>
        {r && (r.accuracyFactor !== 1 || r.kindFactor !== 1) && (
          <span className="text-muted-foreground">
            {" "}
            = {r.relevanceWeight.toFixed(2)} relevance
            {r.accuracyFactor !== 1 ? ` × ${r.accuracyFactor.toFixed(2)} accuracy` : ""}
            {r.kindFactor !== 1 ? ` × ${r.kindFactor.toFixed(2)} re-poster` : ""}
          </span>
        )}
      </p>
      <p>
        {r ? `${r.relevant} relevant of ${r.stored} stored` : "No posts"} among the newest{" "}
        {loadedPosts.toLocaleString("en-US")} posts
        {w.thin && `: too few to weigh, so relevance is neutral`}
      </p>
      <p>
        {a === undefined
          ? "Figures: none judged yet"
          : a.accuracy === undefined || a.lowerBound === undefined
            ? `Figures: too few to judge: ${a.judged}`
            : `Figures: ${pct(a.accuracy)} held (${a.held} held, ${a.outlier} outlier of ${a.judged}; at least ${pct(a.lowerBound)})`}
        {a && a.corrected > 0 ? ` · ${a.corrected} unit-corrected` : ""}
      </p>
      {w.sharedWith.length > 0 && <p>One outlet with {w.sharedWith.join(", ")}</p>}
      <p className="text-xs text-muted-foreground">
        The weight feeds triage: it decides whether two outlets are enough evidence to add a new
        name. Relevance sets it, 0.5–1.5 (neutral under {MIN_RECORD} posts; repeats count as stored
        here): 100% relevant is 1.5, 0% is 0.5. Accuracy scales it by 0.75–1.15 from the lower bound
        of how often the outlet's figures held up against two or more other independent sources
        (neutral under {MIN_JUDGED} judged claims), and a re-poster weighs 0.85. The result stays
        inside 0.5–1.5.
      </p>
    </Section>
  );
}

function Echo({
  f,
  echo: { view, error },
}: {
  f: SourceFacts;
  echo: { view: EchoNetworksView | null; error: string | null };
}) {
  const snap = view?.snapshot;
  return (
    <Section title="Echo network">
      {error ? (
        <p className="text-muted-foreground">The echo networks could not be loaded: {error}</p>
      ) : !view ? (
        <p className="text-muted-foreground">Loading…</p>
      ) : !snap ? (
        <p className="text-muted-foreground">
          {view.note}. Identity gates count by attribution alone until it loads.
        </p>
      ) : (
        <>
          {f.echo ? <EchoNetworkDetail snapshot={snap} network={f.echo} /> : <p>Not in one.</p>}
          <EchoBar snapshot={snap} />
          {f.echo && <ContextChart id={11} label="Echo network" />}
        </>
      )}
    </Section>
  );
}
