import { canonicalUrl } from "@/entities/dispatch/url-key";
import { outletNameOfHost } from "@/entities/dispatch/gap-collected";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  collectionTargets,
  figureBrake,
  gapMemory,
  kindYield,
  readGapSearched,
  recentReports,
  REPORTED_WINDOW_MS,
  WITNESS_KINDS,
  type NewNameCandidate,
  gapYield,
  type GapEventView,
  type GapOutcome,
  type GapTarget,
  type GapYieldRow,
} from "@/entities/drone/collection-gaps";
import { catalogNames } from "@/entities/drone/catalog-names";
import { onSite } from "@/entities/drone/maker-site";
import { mentionsName } from "@/entities/drone/name-key";
import { catalogueView } from "@/entities/drone/identity-group";
import type { Drone } from "@/entities/drone/types";
import { blockedHost, onProbation, sameSite, sourceKeys } from "@/entities/source/discovery";
import { outletKey } from "@/entities/source/outlet-record";
import type { MonitoredSource } from "@/entities/source/types";
import type { DispatchRepository } from "@/shared/contracts/repository";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import type { WebSearch } from "@/shared/contracts/web-search";
import { extractArticle } from "@/shared/infra/article.server";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { radarSteering } from "@/shared/infra/radar/steering.server";
import { gapDailySearches } from "@/shared/infra/config.server";
import { openNextChecks } from "@/shared/infra/dossier-brief";
import { collectSource } from "@/shared/infra/ingest/collect";
import {
  buildCatalogPattern,
  gateVerdict,
  type CatalogueNames,
} from "@/shared/infra/ingest/ingest-relevance";
import { learnedNegativeKeys, notASystemName } from "@/shared/infra/ingest/pipeline";
import { CORROBORATION_MIN_CONFIDENCE } from "@/shared/infra/ingest/auto-triage";
import { serverServices } from "@/shared/infra/server-services.server";
import {
  LocalCandidateRepository,
  LocalDispatchRepository,
  LocalDroneRepository,
  LocalSourceRepository,
} from "@/shared/infra/storage/local-repository";
import type { Candidate } from "@/entities/drone/types";
import { phoneticKey } from "@/entities/drone/name-key";
import { aiReviewed } from "@/entities/drone/queue-standing";
import type { GapCollectionView } from "./gap-collection.functions";
import { askMakersFirst, type MakerLookup } from "./maker-sites.server";
import { datedBy, type PageDate } from "./page-date";
import { checkFetchUrl, resolvePublic, safeGet } from "./safe-fetch.server";

export { checkFetchUrl, isPrivateAddress, safeGet } from "./safe-fetch.server";

/**
 * The loop that goes and looks for what the catalogue is missing and for what its loops wait
 * for. Targets come from the catalogue itself (entities/drone/collection-gaps.ts): a key figure
 * or a propulsion a recently reported entry lacks, a next check its brief lists, a reference
 * system no kept post ever named, and a second source where a loop has one and needs two: a new
 * name in the queue that one outlet reported, an alias one source ties to an entry, a scope one
 * source gives an entry (a result from the outlet that already said it is skipped, and the
 * loop that waits does any deciding; this loop only adds posts). For the alias and the scope,
 * results from an outlet the system already monitors are fetched first, because a page from an
 * outlet known only through these searches is never the witness an identity gate counts; the
 * list of monitored hosts is never sent to the search provider. Each is searched on the web
 * with plain words only (a figure first on the maker's own site, where Wikidata has its address:
 * maker-sites.server.ts), at most three results are fetched, and a page is stored only as an
 * ordinary pending dispatch (through `collectSource`) that passes the relevance gate and names the
 * system searched for. Nothing is analysed here and no model is called: the ordinary pipeline
 * reads the post like any other, so the evidence brake and the verifier apply to it.
 *
 * The search results are the open web, so every fetch is guarded (checkFetchUrl, safeGet): https
 * only, a public dotted host that resolves to a public address, no redirect to anywhere that fails
 * the same test, a size cap and a timeout.
 *
 * The loop's memory is its own `gap_searched` events. The owner takes a search back from its Ledger
 * row (gap-undo.server.ts). A figure from a site we do not follow is unconfirmed until an outlet we
 * follow states it (entities/drone/search-only.ts).
 */
export const GAP_CATEGORY = "source:gaps";
const ACTOR = "sources:gaps";
/** Four runs a day use the daily budget of 40 (GAP_DAILY_SEARCHES). */
export const MAX_TARGETS_PER_RUN = 10;
/** Results fetched per target, however many the provider returns. */
export const MAX_FETCHES_PER_TARGET = 3;
const SEARCH_RESULTS = 10;
const EVENTS_READ = 2000;
/** Between two searches: one of the engines began to refuse at one every two seconds. */
const SEARCH_PAUSE_MS = 10_000;
const DAY_MS = 86_400_000;

export interface GapCollectionReport {
  ran: boolean;
  reason: string;
  searched: number;
  stored: number;
  rejected: Record<string, number>;
  /** Work was waiting and something other than the run's own cap stopped it. */
  cutShort?: boolean;
}

const skipped = (reason: string): GapCollectionReport => ({
  ran: false,
  reason,
  searched: 0,
  stored: 0,
  rejected: {},
});

export const NO_PROVIDER_REASON =
  "no search provider configured (set BRAVE_SEARCH_API_KEY or SEARXNG_URL)";

// ---------------------------------------------------------------------------------------------
// Storing a page

/**
 * The outlet a page is filed under: a monitored source for the host, else one named from the host.
 * On a host of many authors (`multiTenant`) a page is never the monitored channel's: it is filed
 * under the host, so it stays an outlet known only through these searches and is no witness.
 */
export function outletFor(host: string, sources: readonly MonitoredSource[]): MonitoredSource {
  const bare = host.toLowerCase().replace(/^www\./, "");
  const monitored = multiTenant(bare)
    ? undefined
    : sources.find(
        (s) => s.platform !== "Telegram" && sourceKeys(s).some((k) => sameSite(k, bare)),
      );
  if (monitored) return monitored;
  const name = outletNameOfHost(bare);
  return {
    id: `gap-${name.replace(/[^a-z0-9]+/g, "-")}`,
    name,
    platform: "Web",
    handle: `https://${name}/`,
    domain: "Multi",
    notes: "",
    autoSync: false,
  };
}

/**
 * Hosts where one site is many authors, beyond the social and video hosts source discovery
 * already refuses (`blockedHost`): a monitored channel there says nothing about another page on
 * the same host.
 */
const MULTI_TENANT_HOSTS = [
  "t.me",
  "telegra.ph",
  "github.com",
  "medium.com",
  "substack.com",
  "wordpress.com",
  "blogspot.com",
  "livejournal.com",
  "tumblr.com",
  "dzen.ru",
  "indiamart.com",
];

/** Whether a host (lower case, no "www.") carries many authors' pages. */
function multiTenant(host: string): boolean {
  return blockedHost(host) || MULTI_TENANT_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

const hostOf = (url: string): string | undefined => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return undefined;
  }
};

/**
 * Whether a result is from an outlet the system monitors already, on a host of its own. A source
 * on probation is not one: the identity gates do not count it as a witness either.
 */
export function fromMonitoredOutlet(url: string, sources: readonly MonitoredSource[]): boolean {
  const host = hostOf(url);
  if (!host || multiTenant(host)) return false;
  const outlet = outletFor(host, sources);
  return sources.includes(outlet) && !onProbation(outlet);
}

/**
 * Whether a site we do not follow has a name that spells a followed outlet's. Outlets are told apart
 * by name, so it would count as that outlet wherever witnesses are counted.
 */
const borrowsName = (outlet: MonitoredSource, sources: readonly MonitoredSource[]) =>
  !sources.includes(outlet) && sources.some((s) => outletKey(s.name) === outletKey(outlet.name));

/** Stamps what `collectSource` builds, and never stores a duplicate stub (it would name an outlet). */
function stamped(base: DispatchRepository, collectedBy: RawDispatch["collectedBy"]) {
  const w: DispatchRepository = {
    list: () => base.list(),
    has: (id) => base.has(id),
    add: (d) =>
      d.status === "duplicate"
        ? false
        : base.add({ ...d, ...(collectedBy ? { collectedBy } : {}) }),
    update: (id, patch) => base.update(id, patch),
    pending: (limit) => base.pending(limit),
  };
  if (base.preload) w.preload = (ids) => base.preload!(ids);
  if (base.duplicateOf) w.duplicateOf = (f, text) => base.duplicateOf!(f, text);
  if (base.duplicateOfUrl) w.duplicateOfUrl = (u, ex) => base.duplicateOfUrl!(u, ex);
  return w;
}

const bump = (counts: Record<string, number>, key: string) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

interface TargetResult {
  results: number;
  stored: string[];
  rejected: Record<string, number>;
}

type Extract = (
  html: string,
  url: string,
) => Promise<{ text: string; published?: PageDate } | null>;

interface Context {
  dispatches: LocalDispatchRepository;
  sources: readonly MonitoredSource[];
  drones: readonly Drone[];
  /** The catalogue as readers see it: a merged entry answers to its donors' names too. */
  view: readonly Drone[];
  archivedUrls: Set<string>;
  pattern: CatalogueNames | null;
  search: WebSearch;
  isPublic: (host: string) => Promise<boolean>;
  extract: Extract;
  at: string;
}

/** The provider failed on one query. Anything else that throws is ours, storage most likely. */
class SearchFailed extends Error {}

/** Wikipedia and sites that copy it. */
const WIKI =
  /(?:^|\.)(?:wikipedia|wikiwand|wikizero|alchetron|everybodywiki|dbpedia|wiki2|infogalactic|military-history\.fandom)\.(?:org|com)$/;

/**
 * Failed searches in a row that end a run. One query a provider always fails on is not remembered,
 * so it comes back every run: passing it by keeps it from holding up the targets behind it.
 */
const SEARCH_FAILURES_TO_STOP = 3;

async function searchTarget(target: GapTarget, ctx: Context): Promise<TargetResult> {
  const results = await ctx.search
    .search(target.query, { limit: SEARCH_RESULTS })
    .catch((e: unknown) => {
      throw new SearchFailed(e instanceof Error ? e.message : String(e));
    });
  // Only a page of an outlet we follow (a maker among them) can confirm: those are fetched first, in
  // the provider's order otherwise.
  const found =
    WITNESS_KINDS.has(target.kind) || target.kind === "missing_figure"
      ? [
          ...results.filter((r) => fromMonitoredOutlet(r.url, ctx.sources)),
          ...results.filter((r) => !fromMonitoredOutlet(r.url, ctx.sources)),
        ]
      : results;
  const rejected: Record<string, number> = {};
  const stored: string[] = [];
  const drone = target.droneId
    ? (ctx.view.find((d) => d.id === target.droneId) ??
      ctx.drones.find((d) => d.id === target.droneId))
    : undefined;
  const names = drone ? catalogNames(drone) : [target.name];
  const seen = new Set<string>();
  let fetched = 0;
  for (const result of found) {
    const check = checkFetchUrl(result.url);
    if (!check.ok) {
      bump(rejected, check.reason);
      continue;
    }
    const key = canonicalUrl(result.url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    // An engine that does not know the operator answers with the open web.
    if (target.site && !onSite(hostOf(result.url) ?? "", target.site)) {
      bump(rejected, "off_site");
      continue;
    }
    if (ctx.archivedUrls.has(key)) {
      bump(rejected, "already_archived");
      continue;
    }
    // The outlet that already said it cannot be the second source: no fetch is spent on it.
    const resultHost = hostOf(result.url);
    if (
      resultHost &&
      target.outletKeys?.includes(outletKey(outletFor(resultHost, ctx.sources).name))
    ) {
      bump(rejected, "same_outlet");
      continue;
    }
    if (resultHost && borrowsName(outletFor(resultHost, ctx.sources), ctx.sources)) {
      bump(rejected, "named_as_a_followed_outlet");
      continue;
    }
    if (target.skipWikipedia && resultHost && WIKI.test(resultHost)) {
      bump(rejected, "wikipedia");
      continue;
    }
    if (fetched >= MAX_FETCHES_PER_TARGET) {
      bump(rejected, "over_cap");
      continue;
    }
    fetched++;
    const page = await safeGet(result.url, ctx.isPublic);
    if (!page.ok) {
      bump(rejected, page.reason);
      continue;
    }
    if (target.site && !onSite(hostOf(page.url) ?? "", target.site)) {
      bump(rejected, "off_site");
      continue;
    }
    // A redirect may have landed on a page the archive holds already.
    const finalKey = canonicalUrl(page.url);
    if (finalKey !== key && ctx.archivedUrls.has(finalKey)) {
      bump(rejected, "already_archived");
      continue;
    }
    const article = await ctx.extract(page.html, page.url);
    if (!article) {
      bump(rejected, "no_article_text");
      continue;
    }
    const { text } = article;
    if (!gateVerdict(text, ctx.pattern).relevant) {
      bump(rejected, "not_relevant");
      continue;
    }
    if (!names.some((n) => mentionsName(text, n))) {
      bump(rejected, "names_not_target");
      continue;
    }
    // A page that does not carry the alias cannot tie it to the system.
    if (target.alias && !mentionsName(text, target.alias)) {
      bump(rejected, "names_not_target");
      continue;
    }
    const outlet = outletFor(new URL(page.url).hostname, ctx.sources);
    if (borrowsName(outlet, ctx.sources)) {
      bump(rejected, "named_as_a_followed_outlet");
      continue;
    }
    // The same outlet again is the same report: it cannot be the second one (a redirect may have
    // landed there).
    if (target.outletKeys?.includes(outletKey(outlet.name))) {
      bump(rejected, "same_outlet");
      continue;
    }
    const report = await collectSource(
      outlet,
      async () => ({
        ok: true as const,
        posts: [
          {
            id: `web:${page.url}`,
            text,
            url: page.url,
            provenance: { adapterId: "gap-search" },
            ...datedBy(article.published, "gap-search"),
          },
        ],
      }),
      stamped(ctx.dispatches, { loop: "gap", target: target.key, query: target.query, at: ctx.at }),
      { collectorEnvironment: "server" },
    );
    if (report.stored === 0) {
      bump(rejected, "already_archived");
      continue;
    }
    ctx.archivedUrls.add(key);
    ctx.archivedUrls.add(finalKey);
    stored.push(`${outlet.id}|web:${page.url}`);
  }
  return { results: found.length, stored, rejected };
}

/**
 * The queue's candidates that corroboration would group: the same tests `autoTriage` applies, so a
 * name it would never promote is not searched for.
 */
export function newNameCandidates(all: readonly Candidate[]): NewNameCandidate[] {
  const suppressed = learnedNegativeKeys(all);
  return all.flatMap((c) => {
    const name = c.extraction.name?.trim();
    if (c.status !== "pending" || !name || c.extraction.matchId) return [];
    if (!aiReviewed(c)) return [];
    if (c.extraction.confidence < CORROBORATION_MIN_CONFIDENCE) return [];
    if (notASystemName(name, c.source) || suppressed.has(phoneticKey(name))) return [];
    return [
      {
        name,
        source: c.source,
        createdAt: c.createdAt,
        ...(c.extraction.domain ? { domain: c.extraction.domain } : {}),
        ...(c.extraction.origin ? { origin: c.extraction.origin } : {}),
      },
    ];
  });
}

const afterOf = (e: AutonomyEvent): GapEventView => ({
  id: e.id,
  at: e.at,
  after: e.after,
  ...(e.reversedBy ? { undone: true } : {}),
});

/**
 * The posts since `since` and every post a search stored, from the whole archive: the repository
 * holds only the newest 3,000 posts, about ten days of them.
 */
const postsBehind = (events: readonly AutonomyEvent[], since: Date) =>
  serverServices().echo.collectedPosts(
    since.toISOString(),
    events.flatMap((e) => readGapSearched(e.after)?.stored ?? []),
  );

/** How each search of the ledger came out, and what the loop remembers from that per target. */
async function judgedSearches(
  events: readonly AutonomyEvent[],
  catalogue: readonly Drone[],
  queue: readonly Candidate[],
  now: Date,
) {
  const archive = await postsBehind(events, new Date(now.getTime() - REPORTED_WINDOW_MS));
  const views = events.map(afterOf);
  const judged = gapYield(views, catalogue, archive, now.getTime(), queue).rows;
  const outcomes = new Map<string, GapOutcome>(judged.map((r) => [r.eventId, r.outcome]));
  return { archive, judged, memory: gapMemory(views, outcomes) };
}

/**
 * The loop's searches for a missing figure and what it remembers of them, for the radar to show. Their
 * outcome is read from the catalogue and the posts; the queue matters only to a search for a new name.
 */
export async function figureSearches(
  catalogue: readonly Drone[],
  now: Date,
): Promise<{
  memory: ReturnType<typeof gapMemory>;
  made: GapYieldRow[];
  /** Posts and outlets per entry in the last 60 days, as the loop ranks its targets by. */
  reports: ReturnType<typeof recentReports>;
}> {
  const events = await serverServices().ledger.byActions(["gap_searched"], EVENTS_READ);
  const figures = events.filter((e) => readGapSearched(e.after)?.kind === "missing_figure");
  const { archive, memory, judged } = await judgedSearches(figures, catalogue, [], now);
  return { memory, made: judged, reports: recentReports(catalogue, archive, now.getTime()) };
}

/** Searches the ledger holds for the 24 hours before `now`: a rolling day, not a UTC day. */
const searchesInLastDay = (events: readonly AutonomyEvent[], now: Date) =>
  events.filter((e) => now.getTime() - Date.parse(e.at) < DAY_MS).length;

/** The search count against its daily budget, as the loop counts it. */
export async function gapSearchesToday(
  now = new Date(),
): Promise<{ used: number; budget: number }> {
  const events = await serverServices().ledger.byActions(["gap_searched"], EVENTS_READ);
  return { used: searchesInLastDay(events, now), budget: gapDailySearches() };
}

export interface GapRunOptions {
  now?: Date;
  maxTargets?: number;
  dailyBudget?: number;
  /** Test seams: the provider, the address check and the article reader. */
  search?: WebSearch;
  isPublic?: (host: string) => Promise<boolean>;
  extract?: Extract;
  /** Where the makers' addresses are looked up; Wikidata unless a test says otherwise. */
  makers?: MakerLookup;
  /** The wait between two searches. */
  pauseMs?: number;
}

export async function runGapCollection(opts: GapRunOptions = {}): Promise<GapCollectionReport> {
  if (!autonomySwitchEnabled("gap_collection")) return skipped("switched off");
  const services = serverServices();
  const search = opts.search ?? services.webSearch;
  if (search.provider === "none") return skipped(NO_PROVIDER_REASON);
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();

  // The ledger is both the memory and the budget: without it the loop would search blind.
  let events: AutonomyEvent[];
  try {
    events = await services.ledger.byActions(["gap_searched"], EVENTS_READ);
  } catch (e) {
    console.error("[sources:gaps] could not read the ledger", e);
    return skipped("ledger unreadable");
  }
  const budget = opts.dailyBudget ?? gapDailySearches();
  const usedToday = searchesInLastDay(events, now);
  const remaining = budget - usedToday;
  if (remaining <= 0) return skipped(`daily search budget used (${usedToday} of ${budget})`);

  const store = await services.backend.documents();
  const dispatches = new LocalDispatchRepository();
  const drones = new LocalDroneRepository();
  const sources = new LocalSourceRepository();
  const candidates = new LocalCandidateRepository();
  await Promise.all([
    dispatches.attach(store),
    drones.attach(store),
    sources.attach(store),
    candidates.attach(store),
  ]);
  const catalogue = drones.list();
  const queue = candidates.list();
  const { archive, judged, memory } = await judgedSearches(events, catalogue, queue, now);
  let missing: Awaited<ReturnType<typeof services.recall.missing>> = [];
  try {
    missing = await services.recall.missing();
  } catch (e) {
    console.error("[sources:gaps] could not read the recall report", e);
  }
  const view = catalogueView(catalogue);
  const braked = figureBrake(judged, now.getTime());
  const radar = await radarSteering(now.getTime());
  const chosen = collectionTargets({
    attention: radar?.attention,
    drones: catalogue,
    view,
    ...(braked ? {} : { reports: recentReports(catalogue, archive, now.getTime()) }),
    yield: kindYield(judged, now.getTime()),
    nextChecks: catalogue
      .filter((d) => !d.mergedInto)
      .map(openNextChecks)
      .filter((c) => c.checks.length),
    missing,
    newNames: newNameCandidates(queue),
    memory,
    now: now.getTime(),
    limit: Math.min(opts.maxTargets ?? MAX_TARGETS_PER_RUN, remaining),
  });
  const targets = await askMakersFirst(chosen, {
    view,
    memory,
    now: now.getTime(),
    refused: multiTenant,
    ...(opts.makers ? { lookup: opts.makers } : {}),
  });
  const report: GapCollectionReport = {
    ran: true,
    reason: "ok",
    searched: 0,
    stored: 0,
    rejected: {},
  };
  if (targets.length === 0) {
    report.reason = braked ? `missing figures stopped: ${braked}` : "nothing to search for";
    if (braked) report.cutShort = true;
    return report;
  }

  const ctx: Context = {
    dispatches,
    sources: sources.list(),
    drones: catalogue,
    view,
    archivedUrls: new Set(archive.map((d) => canonicalUrl(d.url)).filter(Boolean)),
    pattern: buildCatalogPattern(catalogue),
    search,
    isPublic: opts.isPublic ?? resolvePublic,
    extract: opts.extract ?? extractArticle,
    at: now.toISOString(),
  };

  let failure: string | undefined;
  let failedSearches = 0;
  let failedInARow = 0;
  let lastSearchError = "";
  const pause = () => new Promise((r) => setTimeout(r, opts.pauseMs ?? SEARCH_PAUSE_MS));
  for (const [i, asked] of targets.entries()) {
    if (i > 0) await pause();
    let target = asked;
    let r: TargetResult;
    try {
      r = await searchTarget(target, ctx).catch(async (e: unknown) => {
        if (!target.site || !(e instanceof SearchFailed)) throw e;
        // Not remembered, a maker's site no engine answers for would be asked for every run and keep
        // the entry from its ordinary search: that one is made at once instead.
        console.error(`[sources:gaps] ${target.query} failed; searching the open web`, e.message);
        target = chosen[i]!;
        await pause();
        return searchTarget(target, ctx);
      });
      // The posts first, so an event never describes a write that did not land.
      await dispatches.flush();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (e instanceof SearchFailed) {
        failedSearches++;
        lastSearchError = message;
        if (++failedInARow < SEARCH_FAILURES_TO_STOP) continue;
      }
      failure = message;
      break;
    }
    failedInARow = 0;
    report.searched++;
    report.stored += r.stored.length;
    for (const [k, n] of Object.entries(r.rejected))
      report.rejected[k] = (report.rejected[k] ?? 0) + n;
    await recordAutonomyEvent({
      action: "gap_searched",
      actor: ACTOR,
      actorKind: "system",
      targetCollection: "dispatches",
      // One row a search, so an undo names the search and not every one of its target.
      targetId: `${target.key}#${now.toISOString()}`,
      category: GAP_CATEGORY,
      verdict: r.stored.length ? "stored" : "nothing_kept",
      before: null,
      after: {
        kind: target.kind,
        key: target.key,
        ...(target.droneId ? { droneId: target.droneId } : {}),
        name: target.name,
        query: target.query,
        ...(target.figure ? { figure: target.figure } : {}),
        ...(target.alias ? { alias: target.alias } : {}),
        ...(target.site ? { site: target.site, siteItem: target.siteItem } : {}),
        // The radar's week put it before targets it would otherwise have come after.
        ...(target.attention && radar
          ? { radar: { night: radar.night, outlets: target.attention } }
          : {}),
        provider: search.provider,
        results: r.results,
        stored: r.stored,
        rejected: r.rejected,
      },
      reason: `${target.reason}${target.attention ? `; put earlier because ${target.attention} separate outlet(s) named it in the radar's week` : ""}; ${r.results} result(s), ${r.stored.length} stored`,
      reversible: r.stored.length > 0,
    });
  }
  // Fewer targets than it takes to stop, and every search failed: that run did not work either.
  if (!failure && failedSearches > 0 && report.searched === 0) failure = lastSearchError;
  if (failure) report.cutShort = true;
  report.reason = failure
    ? `stopped: ${failure}`
    : `${braked ? `missing figures stopped: ${braked}; ` : ""}${report.searched} searched, ${report.stored} stored${failedSearches ? `, ${failedSearches} failed (${lastSearchError})` : ""}`;
  return report;
}

/** What the Sources page's Gap collection panel shows. */
export async function readGapView(now = new Date()): Promise<GapCollectionView> {
  const services = serverServices();
  const events = await services.ledger.byActions(["gap_searched"], EVENTS_READ);
  const store = await services.backend.documents();
  const drones = new LocalDroneRepository();
  const candidates = new LocalCandidateRepository();
  await Promise.all([drones.attach(store), candidates.attach(store)]);
  const { rows, summary } = gapYield(
    events.map(afterOf),
    drones.list(),
    await postsBehind(events, now),
    now.getTime(),
    candidates.list(),
  );
  const brake = figureBrake(rows, now.getTime());
  return {
    enabled: autonomySwitchEnabled("gap_collection"),
    provider: services.webSearch.provider,
    dailyBudget: gapDailySearches(),
    usedToday: searchesInLastDay(events, now),
    summary,
    ...(brake ? { brake } : {}),
    rows: rows.slice(0, 25),
  };
}
