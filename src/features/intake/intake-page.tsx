import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  useCandidates,
  useDispatches,
  useDrones,
  useServices,
  useAttached,
} from "@/shared/infra/use-services";
import {
  QUEUE_STANDINGS,
  queueStandings,
  type QueueStandingKind,
} from "@/entities/drone/queue-standing";
import { fetchSwitches } from "@/shared/infra/autonomy/switches.functions";
import { QueueBreakdown } from "./queue-breakdown";
import { SetAsideSection } from "./set-aside";
import { fetchIntakeArticle, isBareUrl } from "@/shared/infra/sources/intake-fetch.functions";
import { Input } from "@/shared/ui/fields";
import {
  Btn,
  EmptyNote,
  Eyebrow,
  Loading,
  PageFigures,
  PageTitle,
  Panel,
} from "@/shared/ui/primitives";
import { ThresholdScale } from "@/shared/ui/confidence";
import { FileDropZone } from "@/shared/ui/file-drop-zone";
import { cn } from "@/lib/utils";
import { runTwoTier } from "@/shared/infra/ingest/pipeline";
import type { Candidate } from "@/entities/drone/types";
import { evidencePhotos } from "@/entities/media/types";
import { CandidateRow } from "./candidate-row";
import { groupByStanding } from "./queue-plan";
import { groupUnresolvedFamilies, pageQueue } from "./intake-queue";
import { INTAKE_PAGE_SIZE } from "./intake-search";

const SAMPLE = `Telegram dispatch: Russia launched Geran-5 jet drones, one intercepted by a STING S interceptor. 4 jammers onboard and new 1575 MHz CRPA. Cruise 600 km/h, range 1000 km, 90 kg warhead. Unit cost $15,000-$20,000.`;

/**
 * The names a family group is titled by. Several candidates from one report are named by their
 * own names; a single multi-system candidate is named by the systems it contains, since its own
 * name is only one of them.
 */
function familyNames(family: readonly Candidate[]): string[] {
  const only = family.length === 1 ? family[0] : undefined;
  const systems = only?.extraction.systems ?? [];
  if (only && systems.length > 1) return systems.map((s) => s.name);
  return family.map((c) => c.extraction.name ?? "Unnamed system");
}

export function IntakePage({
  initialStanding,
  draft,
  draftSource,
  page = 1,
  onPageChange,
}: {
  initialStanding?: string | undefined;
  draft?: string | undefined;
  draftSource?: string | undefined;
  /** The queue's page, from the URL; each page reveals one more block of pending candidates. */
  page?: number;
  onPageChange: (page: number) => void;
}) {
  const svc = useServices();
  const attached = useAttached();
  const candidates = useCandidates();
  const intakeFetch = useServerFn(fetchIntakeArticle);
  const [raw, setRaw] = useState("");
  const [source, setSource] = useState("Analyst paste");
  const [busy, setBusy] = useState(false);
  const [deep, setDeep] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // The last paste's confidence, marked on the routing scale.
  const [lastConfidence, setLastConfidence] = useState<number | null>(null);
  const visible = page * INTAKE_PAGE_SIZE;
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  const dispatches = useDispatches();
  useEffect(() => {
    if (!busy || !startedAt) return;
    const id = setInterval(() => setNowTick(Date.now()), 500);
    return () => clearInterval(id);
  }, [busy, startedAt]);
  useEffect(() => {
    if (draft) {
      setRaw(draft);
      if (draftSource) setSource(draftSource);
    }
  }, [draft, draftSource]);

  const submit = async () => {
    if (!raw.trim()) return;
    setBusy(true);
    setStartedAt(Date.now());
    setMsg(null);
    setFailed(false);
    try {
      const {
        escalationThreshold,
        autoMergeThreshold,
        autoPromoteThreshold,
        autoDiscardThreshold,
        heuristicFirst,
      } = svc.settings;
      let text = raw;
      if (isBareUrl(raw)) {
        setMsg("Reading the linked article");
        const fetched = await intakeFetch({ data: { url: raw } });
        if (!fetched.ok) {
          setFailed(true);
          setMsg(
            `Could not read the link: ${fetched.error}. Paste the article text directly instead.`,
          );
          setBusy(false);
          setStartedAt(null);
          return;
        }
        // Keep the URL in the record for provenance; the extractor sees it plus the article body.
        text = `${raw.trim()}\n\n${fetched.text}`;
      }
      const r = await runTwoTier(text, source, {
        ...svc,
        escalationThreshold,
        autoMergeThreshold,
        autoPromoteThreshold,
        autoDiscardThreshold,
        heuristicFirst,
        // Escalation is otherwise automatic: needsDeepAI only reaches tier 2 on low confidence,
        // unresolved multi-system attribution, or conflicting identity. An analyst pasting a
        // report by hand is the one case where the tier-2 budget is usually worth spending, so
        // this asks for it directly rather than leaving it to the gate. The tier-2 call runs
        // through the same provider chain as tier 1, so a busy provider falls back rather than
        // failing the paste.
        ...(deep ? { forceDeepAnalysis: true } : {}),
      });
      const conf = r.candidate.extraction.confidence;
      const by = `at ${Math.round(conf * 100)}% by Tier ${r.candidate.tier}`;
      setLastConfidence(conf);
      setMsg(
        r.kind === "auto-merged"
          ? `Merged into ${r.droneId} ${by}`
          : r.kind === "auto-promoted"
            ? `Promoted as the new system ${r.droneId} ${by}`
            : r.kind === "auto-discarded"
              ? `Discarded as low confidence ${by}`
              : `Queued for triage ${by}`,
      );
      setRaw("");
    } catch (e) {
      setFailed(true);
      setMsg(`Extraction failed: ${(e as Error).message}`);
    }
    setBusy(false);
    setStartedAt(null);
  };
  // Memoised on the list itself: a fresh array every render would defeat every memo below, and
  // each keystroke in the paste box would regroup the whole queue.
  const allPending = useMemo(() => candidates.filter((c) => c.status === "pending"), [candidates]);
  const resolved = useMemo(() => candidates.filter((c) => c.status !== "pending"), [candidates]);

  // Why each pending candidate is still here (queue-standing.ts, the rules the sync acts on). The
  // catalogue is the stored list, merge redirects included; the hook only re-renders on a change.
  useDrones();
  const stored = svc.drones.list();
  // The queue drain switch, read from the server. Unknown (the call failed, or has not come back)
  // reads as on, the wording the page had before it could ask.
  const [drainOn, setDrainOn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    fetchSwitches().then(
      (r) => live && setDrainOn(r.switches.find((x) => x.name === "queue_drain")?.on ?? null),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  // One clock for the standings and for the dates the rows print.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the clock is re-read when the data changes
  const now = useMemo(() => Date.now(), [candidates, dispatches, stored, drainOn]);
  const standings = useMemo(() => {
    const posts = new Map(dispatches.map((x) => [x.id, x]));
    return queueStandings({
      candidates,
      drones: stored,
      now,
      drain: drainOn !== false,
      posts: (id) => {
        const x = posts.get(id);
        if (!x) return undefined;
        return {
          hasText: x.status === "processed" && !!x.text.trim(),
          handedBack: !!x.unreviewedHandBackAt,
          queued: x.status === "pending" || x.reanalyze === true,
          photos: evidencePhotos(x.media),
          publishedAt: x.publishedAt,
        };
      },
    });
  }, [candidates, dispatches, stored, drainOn, now]);
  const groups = useMemo(
    () => groupByStanding(allPending, standings, now),
    [allPending, standings, now],
  );
  // Closed to begin with: the page leads with what the system is waiting for, and only the group
  // an analyst opens renders its candidates.
  const [openStanding, setOpenStanding] = useState<QueueStandingKind | null>(
    QUEUE_STANDINGS.find((k) => k === initialStanding) ?? null,
  );
  const pending = useMemo(
    () => groups.find((g) => g.standing === openStanding)?.candidates ?? [],
    [groups, openStanding],
  );

  // Queue candidates that came from the same report are often the same base/variant family split
  // during multi-system extraction. Group them so an analyst can resolve one against the other.
  const unresolvedFamilies = useMemo(() => groupUnresolvedFamilies(pending), [pending]);
  const familyCandidateIds = useMemo(
    () => new Set(unresolvedFamilies.flat().map((c) => c.id)),
    [unresolvedFamilies],
  );
  const ungroupedPending = useMemo(
    () => pending.filter((c) => !familyCandidateIds.has(c.id)),
    [pending, familyCandidateIds],
  );

  const standingProp = (id: string) => {
    const standing = standings.get(id);
    return standing ? { standing } : {};
  };

  // Families and single candidates share one page, so "Show 20 more" reveals at most 20 items.
  const queueItems = unresolvedFamilies.length + ungroupedPending.length;
  const shown = useMemo(
    () => pageQueue(unresolvedFamilies, ungroupedPending, visible),
    [unresolvedFamilies, ungroupedPending, visible],
  );

  // Repositories fill asynchronously after SSR; until they attach, "Queue clear" would be a lie.
  const detectedLang = /[Ѐ-ӿ]/.test(raw)
    ? /[A-Za-z]/.test(raw)
      ? "Mixed script"
      : "Cyrillic"
    : raw.trim()
      ? "Latin"
      : null;
  const bareUrl = isBareUrl(raw);
  const possibleDuplicate = useMemo(() => {
    const m = raw.match(/https?:\/\/\S+/);
    if (!m) return false;
    const url = m[0];
    return dispatches.some((d) => d.url === url || d.text.includes(url));
  }, [raw, dispatches]);

  if (!attached) return <Loading label="Loading queue…" />;

  const { autoDiscardThreshold, escalationThreshold, autoMergeThreshold, autoPromoteThreshold } =
    svc.settings;
  const thresholds = { discardBelow: autoDiscardThreshold, mergeFrom: autoMergeThreshold };
  const pct = (x: number) => Math.round(x * 100);
  const route: { at: string; then: string }[] = [
    { at: `below ${pct(autoDiscardThreshold)}`, then: "Discarded as low confidence" },
    { at: `below ${pct(escalationThreshold)}`, then: "Read again by Tier 2 first" },
    { at: `below ${pct(autoMergeThreshold)}`, then: "Queued under a standing" },
    { at: `${pct(autoMergeThreshold)} and up`, then: "Merged, when it matches a system" },
    {
      at: `${pct(autoPromoteThreshold)} and up`,
      then: "Promoted, when the name is new and unique",
    },
  ];
  const resolvingNext = groups
    .filter((g) => g.next.kind === "sync")
    .reduce((n, g) => n + g.nextCount, 0);
  const status = [
    detectedLang &&
      `${detectedLang} script, ${raw.trim().length.toLocaleString("en-US")} characters`,
    bareUrl && "a link, read on the server when ingested",
    possibleDuplicate && "possibly ingested before",
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <div className="space-y-6">
      <PageTitle
        subtitle="Paste a dispatch and see where the queue's rules send it"
        aside={
          <PageFigures
            items={[
              { label: "Pending", value: allPending.length.toLocaleString("en-US") },
              { label: "Resolve next sync", value: resolvingNext.toLocaleString("en-US") },
              {
                label: "Queue drain",
                value: drainOn === null ? "–" : drainOn ? "On" : "Off",
              },
            ]}
          />
        }
      >
        Intake
      </PageTitle>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <Panel
          title="Paste a dispatch"
          className="lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto"
          right={
            <span
              className="min-w-0 truncate font-mono text-2xs text-muted-foreground"
              title={`Tier 1 ${svc.tier1.label}, Tier 2 ${svc.tier2.label}`}
            >
              {svc.tier1.label} → {svc.tier2.label}
            </span>
          }
          contentClassName="space-y-4"
        >
          <FileDropZone
            label="Dispatch text, a link or a dropped file"
            value={raw}
            onChange={setRaw}
            status={
              status && (
                <span className={cn(possibleDuplicate && "text-warning")}>
                  {status[0]!.toUpperCase() + status.slice(1)}
                </span>
              )
            }
          />
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={source}
              onChange={(e) => setSource(e.target.value)}
              className="w-auto min-w-40 flex-1"
              placeholder="Source"
              aria-label="Source"
            />
            <Btn variant="ghost" onClick={() => setRaw(SAMPLE)}>
              Sample
            </Btn>
            <Btn onClick={submit} disabled={busy || !raw.trim()}>
              {busy ? "Reading…" : deep ? "Ingest with Tier 2" : "Ingest"}
            </Btn>
          </div>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} />
            Always run Tier 2, slower and costs more
          </label>
          {busy && startedAt && (
            <p className="font-mono text-xs text-muted-foreground">
              {msg ?? (deep ? "Heuristic, Tier 1, Tier 2" : "Heuristic, Tier 1, gates")},{" "}
              {Math.max(1, Math.round((nowTick - startedAt) / 1000))}s
            </p>
          )}
          {msg && !busy && (
            <p
              aria-live="polite"
              className={cn(
                "rounded-md px-3 py-2 text-sm [overflow-wrap:anywhere]",
                failed ? "bg-destructive/10 text-destructive" : "bg-selected text-foreground",
              )}
            >
              {msg}
            </p>
          )}
          <div className="space-y-3 border-t border-border pt-4">
            <h3 className="text-sm font-medium text-foreground">Where a result goes</h3>
            <ThresholdScale
              label="Confidence thresholds that route a pasted dispatch"
              stops={[
                { at: autoDiscardThreshold, label: "discard" },
                { at: escalationThreshold, label: "tier 2" },
                { at: autoMergeThreshold, label: "merge" },
                { at: autoPromoteThreshold, label: "new" },
              ]}
              marker={
                lastConfidence === null
                  ? undefined
                  : { at: lastConfidence, label: `last ${pct(lastConfidence)}` }
              }
            />
            <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
              {route.map((r) => (
                <div key={r.at} className="contents">
                  <dt className="font-mono text-xs leading-5 text-muted-foreground">{r.at}</dt>
                  <dd className="text-foreground">{r.then}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs leading-relaxed text-muted-foreground">
              A bare link is fetched and read on the server first. If no AI provider answers, the
              built-in heuristic reads the dispatch and the candidate is marked degraded.
            </p>
          </div>
        </Panel>
        <div className="min-w-0 space-y-6">
          <Panel
            title="Queue"
            right={
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {allPending.length.toLocaleString("en-US")} pending
              </span>
            }
          >
            <p className="mb-3 text-sm text-muted-foreground">
              Rules work the queue. Each standing says what resolves it and when; decide a candidate
              yourself only to override.
            </p>
            {drainOn === false && (
              <p className="mb-3 rounded-md bg-warning/10 px-3 py-2 text-sm text-warning">
                The queue drain is switched off: nothing below is set aside automatically.
              </p>
            )}
            <QueueBreakdown
              groups={groups}
              open={openStanding}
              now={now}
              onToggle={(s) => {
                setOpenStanding(s);
                // Each group starts from its first page.
                if (page > 1) onPageChange(1);
              }}
            >
              {() => (
                <div className="space-y-2">
                  {shown.families.length > 0 && (
                    <div className="mb-4 space-y-2">
                      <Eyebrow>Unresolved variant families</Eyebrow>
                      {shown.families.map((family) => (
                        <div
                          key={family.map((c) => c.id).join(":")}
                          className="space-y-2 rounded-md border border-border p-2.5"
                        >
                          <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                            <span className="text-sm font-medium text-foreground">
                              {familyNames(family).join(" / ")}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {family.some((c) =>
                                (c.extraction.systems ?? []).some((s) => s.variantOf),
                              )
                                ? "Resolve one as the base, one as its variant"
                                : "Choose whether one is a variant of the other"}
                            </span>
                          </p>
                          <ul className="space-y-1.5">
                            {family.map((c) => (
                              <CandidateRow
                                key={c.id}
                                c={c}
                                now={now}
                                thresholds={thresholds}
                                {...standingProp(c.id)}
                              />
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  )}
                  <ul className="space-y-1.5">
                    {shown.singles.map((c) => (
                      <CandidateRow
                        key={c.id}
                        c={c}
                        now={now}
                        thresholds={thresholds}
                        {...standingProp(c.id)}
                      />
                    ))}
                  </ul>
                  {/* One shared page across both lists, so a backlog of multi-system reports cannot
                      push the rest of the group out of reach. */}
                  {shown.hiddenRemaining > 0 && (
                    <div className="flex flex-wrap items-center gap-3 pt-2">
                      <Btn variant="ghost" onClick={() => onPageChange(page + 1)}>
                        Show {Math.min(INTAKE_PAGE_SIZE, shown.hiddenRemaining)} more
                      </Btn>
                      <span className="text-xs text-muted-foreground">
                        Showing {shown.shownCount} of {queueItems}, a family counts as one
                      </span>
                    </div>
                  )}
                </div>
              )}
            </QueueBreakdown>
            {!allPending.length && <EmptyNote>Queue clear</EmptyNote>}
          </Panel>
          <SetAsideSection candidates={candidates} />
          {resolved.length > 0 && (
            <Panel
              title="Resolved"
              right={<span className="font-mono text-xs text-muted-foreground">latest 10</span>}
            >
              <ul className="space-y-1.5">
                {resolved.slice(0, 10).map((c) => (
                  <CandidateRow key={c.id} c={c} now={now} thresholds={thresholds} />
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
