import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { Domain } from "@/entities/drone/types";
import type { MonitoredSource, SourcePlatform } from "@/entities/source/types";
import {
  useAttached,
  useDispatches,
  useDrones,
  useServices,
  useSources,
} from "@/shared/infra/use-services";
import type { DispatchStatus } from "@/entities/dispatch/types";
import { fetchSourcePosts } from "@/shared/infra/sources/source-fetch.functions";
import { FETCH_CONCURRENCY, sourceHost } from "@/shared/infra/sources/fetch-posts";
import { mapWithConcurrency } from "@/shared/infra/sources/pool";
import { healthAfterFetch, isCollectable } from "@/entities/source/health";
import { getSyncState } from "@/shared/infra/sources/source-sync.functions";
import { getStoreStatus } from "@/shared/infra/storage/store.functions";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Btn, Loading, PageFigures, PageTitle, Panel } from "@/shared/ui/primitives";
import {
  collectSource,
  fetchingProgress,
  isStale,
  processPending,
  progressFromItem,
  type WorkProgress,
} from "@/shared/infra/ingest/auto-ingest";
import { isLive } from "./sources-work";
import { useSourceSyncState } from "./use-source-sync-state";
import { confirmedBySource, sourceFacts, weightsBySource } from "./source-facts";
import { SourceSheet } from "./source-sheet";
import type { SourceStatus } from "./source-status";
import { SourceWatchlist } from "./source-watchlist";
import { loadedCounts } from "./sources-yield";
import { useArchiveYield } from "./use-archive-yield";
import { useEchoNetworks } from "./use-echo-networks";
import { AddSourceForm, type SourceDraft } from "./source-add-form";
import { CollectionPanel } from "./collection-panel";
import { GapCollectionPanel } from "./gap-collection-panel";
import { DiscoveryCandidatesPanel } from "./discovery-candidates-panel";

export function SourcesPage() {
  const svc = useServices();
  const attached = useAttached();
  const sources = useSources();
  const fetchFn = useServerFn(fetchSourcePosts);
  const stateFn = useServerFn(getSyncState);
  const [f, setF] = useState<SourceDraft>({
    name: "",
    platform: "Telegram" as SourcePlatform,
    handle: "",
    domain: "Air" as Domain,
    notes: "",
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [work, setWork] = useState<WorkProgress | null>(null);
  const [stopped, setStopped] = useState<string | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [syncState, setSyncState] = useSourceSyncState(stateFn);
  const [postgres, setPostgres] = useState(false);
  const [openId, setOpenId] = useState<string>();
  const [tab, setTab] = useState("watchlist");
  const dispatches = useDispatches();
  const drones = useDrones();
  const echo = useEchoNetworks();
  const svcRef = useRef(svc);
  svcRef.current = svc;
  // Stable per tab, not per call: a lease must survive re-renders so `finally` can release
  // the rows this tab actually claimed, and two tabs must never share an owner.
  const ownerRef = useRef<string>(crypto.randomUUID());
  const workRef = useRef<WorkProgress | null>(null);
  workRef.current = work;
  const lastReload = useRef(0);
  const say = (m: string) => setLog((l) => [m, ...l].slice(0, 40));

  const collectOne = useCallback(
    async (s: MonitoredSource) => {
      const sv = svcRef.current;
      const c = await collectSource(
        s,
        (x) => fetchFn({ data: { platform: x.platform, handle: x.handle, sourceId: x.id } }),
        sv.dispatches,
        { collectorEnvironment: "client" },
      );
      sv.sources.update(s.id, {
        lastFetched: new Date().toISOString(),
        lastError: c.error,
        ...healthAfterFetch(s, c.error, Date.now(), c.fetched),
      });
      say(
        c.error
          ? `${s.name}: ${c.error}`
          : `${s.name}: ${c.fetched} fetched · ${c.stored} new · ${c.duplicates} duplicates · ${c.durationMs}ms`,
      );
      return c;
    },
    [fetchFn],
  );

  const processQueue = useCallback(async () => {
    const sv = svcRef.current;
    const deps = {
      ...sv,
      escalationThreshold: sv.settings.escalationThreshold,
      autoMergeThreshold: sv.settings.autoMergeThreshold,
      autoPromoteThreshold: sv.settings.autoPromoteThreshold,
      autoDiscardThreshold: sv.settings.autoDiscardThreshold,
      heuristicFirst: sv.settings.heuristicFirst,
      // Same as the cron task: an outage leaves posts pending rather than final and heuristic-only.
      deferOnOutage: true,
    };
    // Followed while the run lasts, so a name rejected elsewhere in the meantime is known here.
    const unfollow = sv.candidates.subscribe(() => {});
    try {
      // Names an analyst has rejected are read from the candidates, which are not loaded at startup.
      if (!sv.candidates.loaded) say("Queue: loading the candidates first");
      try {
        await sv.candidates.load();
      } catch (e) {
        say(`Queue: not started, the candidates could not be loaded (${(e as Error).message})`);
        return;
      }
      const p = await processPending(sv.dispatches, deps, 20, {
        owner: ownerRef.current,
        onItem: (event) => setWork(progressFromItem(event)),
      });
      // Claimed 0 while work remains means another worker (usually the cron task) holds every
      // pending dispatch right now - worth saying, or the button looks broken.
      if (p.leased === 0 && p.remaining > 0) {
        setStopped(null);
        say(
          `Queue: nothing claimed - another run holds all ${p.remaining} pending. Try again shortly.`,
        );
        return;
      }
      setStopped(p.stopReason ?? null);
      say(
        `Queue: ${p.processed} analysed (${p.merged} merged, ${p.promoted} promoted, ${p.discarded} discarded, ${p.queued} queued) · ${p.irrelevant} not drone-related · ${p.failed ? `${p.failed} failed${p.stopReason ? ` · ${p.stopReason}` : ""} · ` : ""}${p.remaining} waiting`,
      );
    } finally {
      unfollow();
      setWork(null);
    }
  }, []);

  const syncOne = useCallback(
    async (s: MonitoredSource) => {
      setWork(fetchingProgress(s.name, 1, 1));
      try {
        await collectOne(s);
        await processQueue();
      } finally {
        setWork(null);
      }
    },
    [collectOne, processQueue],
  );

  const syncRow = async (s: MonitoredSource) => {
    setBusy(s.id);
    try {
      await syncOne(s);
    } finally {
      setBusy(null);
    }
  };

  const syncAll = useCallback(async () => {
    setBusy("all");
    // Same rule as auto-sync: off and paused sources are skipped; each still has its own Sync.
    const list = svcRef.current.sources
      .list()
      .filter((x) => x.platform !== "X" && isCollectable(x));
    try {
      // Parallel lanes, one in-flight request per host: the same shape as the server's collection
      // pass, so a slow source no longer queues up behind 78 others before the queue is touched.
      await mapWithConcurrency(list, FETCH_CONCURRENCY, collectOne, {
        key: sourceHost,
        onSettled: (p) => setWork(fetchingProgress(p.item.name, p.done, p.total)),
      });
    } finally {
      setWork(null);
      setBusy(null);
    }
    try {
      setSyncState(await stateFn());
    } catch {
      /* the poll retries */
    }
  }, [collectOne, stateFn, setSyncState]);

  useEffect(() => {
    getStoreStatus()
      .then((s) => setPostgres(s.postgres))
      .catch(() => setPostgres(false));
  }, []);

  // While the server run is live and this tab is idle, refresh caches so pending counts move.
  // At most every 10s. Skip the snapshot if this tab started writing during the load.
  useEffect(() => {
    if (!isLive(syncState?.progress ?? null) || workRef.current) return;
    const now = Date.now();
    if (now - lastReload.current < 10_000) return;
    lastReload.current = now;
    const apply = () => workRef.current === null;
    void svcRef.current.dispatches.reload(apply);
    void svcRef.current.sources.reload(apply);
  }, [syncState]);

  const add = () => {
    if (!f.name.trim() || !f.handle.trim()) return;
    svc.sources.add({
      id: crypto.randomUUID(),
      ...f,
      name: f.name.trim(),
      handle: f.handle.trim(),
    });
    setF({ ...f, name: "", handle: "", notes: "" });
  };
  // Every status is listed explicitly. The object literal used to lean on an `as` cast, which meant
  // a status added to the union later counted as NaN in this tab instead of failing to compile.
  const counts: Record<DispatchStatus, number> = {
    pending: 0,
    processed: 0,
    irrelevant: 0,
    failed: 0,
    duplicate: 0,
  };
  for (const d of dispatches) counts[d.status]++;
  const stale = dispatches.filter(isStale).length;

  const archive = useArchiveYield(busy);
  const postCounts = useMemo(
    () =>
      archive === "loading"
        ? null
        : typeof archive === "object"
          ? archive
          : loadedCounts(dispatches),
    [archive, dispatches],
  );
  const confirmed = useMemo(() => confirmedBySource(drones, sources), [drones, sources]);
  // Judges every figure of the catalogue against its others, so the page is drawn before it.
  const read = useDeferredValue(
    useMemo(() => ({ sources, drones, dispatches }), [sources, drones, dispatches]),
    null,
  );
  const weights = useMemo(
    () => read && weightsBySource(read.sources, read.drones, read.dispatches),
    [read],
  );
  const facts = sourceFacts({
    sources,
    counts: postCounts,
    confirmed,
    weights,
    networks: echo.view?.snapshot?.networks ?? [],
  });
  const total = postCounts && {
    stored: [...postCounts.bySource.values()].reduce((n, y) => n + y.stored, 0),
    waiting: [...postCounts.bySource.values()].reduce((n, y) => n + y.waiting, 0),
  };
  const withStatus = (status: SourceStatus) =>
    facts.filter((x) => x.standing.status === status).length.toLocaleString("en-US");
  /** Active and silent need the posts of the whole period; without them the number is not known. */
  const fromPosts = (status: SourceStatus) =>
    !postCounts ? "…" : postCounts.coversRecent ? withStatus(status) : "not known";
  const remote = syncState?.progress ?? null;

  // Until the store attaches, an empty watchlist would tell the analyst to add sources when
  // their sources are simply still loading.
  if (!attached) return <Loading label="Loading sources…" />;

  return (
    <div className="space-y-4">
      <PageTitle
        subtitle="Monitored channels and sites, how much each yields, and the collection that reads them"
        aside={
          <PageFigures
            items={[
              { label: "Active", value: fromPosts("active") },
              { label: "Silent", value: fromPosts("silent") },
              { label: "Broken", value: withStatus("broken") },
              {
                label: "Gave a confirmed figure",
                value: `${confirmed.size} of ${sources.length}`,
              },
            ]}
          />
        }
      >
        Sources
      </PageTitle>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-auto max-w-full flex-wrap">
          <TabsTrigger value="watchlist">Watchlist</TabsTrigger>
          <TabsTrigger value="collection">Collection</TabsTrigger>
          <TabsTrigger value="add">Add source</TabsTrigger>
        </TabsList>

        <TabsContent value="watchlist" className="mt-4">
          <Panel title={`Monitored sources · ${sources.length}`}>
            <Link
              to="/dispatches"
              className="mb-3 flex items-center justify-between gap-3 rounded-md border border-primary/25 bg-selected px-3 py-2.5 text-sm font-medium text-primary transition-colors hover:border-primary pointer-coarse:min-h-11"
            >
              <span>
                Intel feed
                {total &&
                  ` · ${total.stored.toLocaleString("en-US")} posts · ${total.waiting.toLocaleString("en-US")} waiting`}
              </span>
              <span>→</span>
            </Link>
            {postCounts?.basis === "loaded" && (archive === "failed" || dispatches.length > 0) && (
              <p role="status" className="mb-3 text-sm text-warning">
                {archive === "failed"
                  ? "The archive could not be counted. "
                  : "This storage cannot count the whole archive. "}
                Post counts are of the {dispatches.length.toLocaleString("en-US")} newest posts,
                loaded here.
              </p>
            )}
            {sources.length === 0 ? (
              <p className="py-3 text-sm text-muted-foreground">
                No sources monitored yet.{" "}
                <Btn variant="link" onClick={() => setTab("add")}>
                  Add your first source
                </Btn>
              </p>
            ) : (
              <SourceWatchlist facts={facts} counts={postCounts} onOpen={setOpenId} />
            )}
          </Panel>
        </TabsContent>

        <TabsContent value="collection" className="mt-4 space-y-4">
          <GapCollectionPanel />
          <DiscoveryCandidatesPanel />
          <CollectionPanel
            busy={busy}
            setBusy={setBusy}
            postgres={postgres}
            syncState={syncState}
            setSyncState={setSyncState}
            work={work}
            remote={remote}
            stopped={stopped}
            pending={counts.pending}
            failed={counts.failed}
            stale={stale}
            say={say}
            onSyncAll={syncAll}
            onProcessQueue={processQueue}
            onAddSource={() => setTab("add")}
          />
          {log.length > 0 && (
            <Panel title="Activity log">
              <ul className="space-y-1 font-mono text-xs">
                {log.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </Panel>
          )}
        </TabsContent>

        <TabsContent value="add" className="mt-4">
          <Panel title="Add source">
            <AddSourceForm f={f} setF={setF} onAdd={add} />
          </Panel>
        </TabsContent>
      </Tabs>
      <SourceSheet
        facts={facts.find((x) => x.s.id === openId)}
        counts={postCounts}
        echo={echo}
        loadedPosts={dispatches.length}
        busy={busy}
        onSync={syncRow}
        onClose={() => setOpenId(undefined)}
      />
    </div>
  );
}
