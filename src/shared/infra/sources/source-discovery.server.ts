import { yieldBySource } from "@/entities/source/cadence";
import {
  MIN_PARSED_POSTS,
  MIN_RELEVANT_POSTS,
  PROBATION_MS,
  discoveryExclusions,
  findCandidates,
  probationVerdict,
  sameSite,
  type DiscoveryCandidate,
} from "@/entities/source/discovery";
import { discoveryView } from "@/entities/source/discovery-view";
import { SEED_SOURCES } from "@/entities/source/seed";
import type { MonitoredSource } from "@/entities/source/types";
import { loopCap } from "@/shared/infra/autonomy/loop-cap";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { DRONE_HINT, buildCatalogPattern } from "@/shared/infra/ingest/ingest-relevance";
import { serverServices } from "@/shared/infra/server-services.server";
import {
  LocalDispatchRepository,
  LocalDroneRepository,
  LocalSourceRepository,
} from "@/shared/infra/storage/local-repository";
import type { DiscoveryPanelView } from "./source-discovery.functions";
import { FETCH_TIMEOUT_MS, fetchOne, type FetchedPost } from "./fetch-posts";
import { fetchThirdParty } from "./safe-fetch.server";

/**
 * The loop that finds its own sources. A channel or outlet that enough independent monitored
 * outlets cite in drone-relevant posts is fetched through the real collector; if it yields enough
 * posts and some of them pass the relevance gate it is added as an ordinary source with a
 * `discovered` marker and a ledger event. It then serves a probation: zero relevant posts turn it
 * off again (`source_discovery_withdrawn`, which `markReversed` links to the addition).
 *
 * The analyst outranks it. A source it did not add is never touched. One an analyst switched off
 * stays in the list, so it is never a candidate again; one an analyst removed leaves no trace in
 * the list, so the loop reads its own `source_discovered` events and treats every addition whose
 * source is gone as removed. A withdrawn source carries no `disabledReason`, so the weekly probe
 * (probeDue) never turns it back on.
 *
 * The cap is `loopCap` from the ledger (1 per run, growing to 2 as additions survive; paused when
 * most are reversed). Its contract fits a daily loop: survival is one daily recheck.
 */
export const MAX_ADDS_PER_RUN = 2;
/** Fetch tests per run, so a day of unusable candidates costs a handful of requests. */
export const MAX_TESTS_PER_RUN = 6;
export const DISCOVERY_CATEGORY = "source:discovery";
const ACTOR = "sources:discover";
const EVENTS_READ = 2000;
const FEED_PATHS = ["/feed", "/rss"];

export interface SourceDiscoveryReport {
  ran: boolean;
  reason: string;
  added: string[];
  withdrawn: string[];
  confirmed: string[];
  declined: string[];
}

const skipped = (reason: string): SourceDiscoveryReport => ({
  ran: false,
  reason,
  added: [],
  withdrawn: [],
  confirmed: [],
  declined: [],
});

async function pageText(url: string): Promise<string | null> {
  try {
    // The host came from a citation in a post, so it is fetched through the guard.
    const r = await fetchThirdParty(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; DroneINT/1.0)" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    return r.ok ? (await r.text()).slice(0, 500_000) : null;
  } catch {
    return null;
  }
}

/** Feed URLs a site offers: its advertised alternates first, then the conventional paths. */
function feedUrls(html: string | null, host: string): string[] {
  const base = `https://${host}/`;
  const out: string[] = [];
  const add = (href: string) => {
    try {
      const u = new URL(href, base);
      // Same site and https only: the page is the candidate's, so its links are not trusted.
      if (u.protocol === "https:" && sameSite(u.hostname.toLowerCase(), host))
        out.push(u.toString());
    } catch {
      /* not a URL */
    }
  };
  for (const tag of html?.match(/<link\b[^>]*>/gi) ?? []) {
    if (!/rel=["']?alternate/i.test(tag) || !/type=["']?application\/(rss|atom)\+xml/i.test(tag))
      continue;
    const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
    if (href) add(href.replace(/&amp;/g, "&"));
  }
  for (const p of FEED_PATHS) add(p);
  return [...new Set(out)].slice(0, 4);
}

type Adoption =
  | { ok: true; platform: "Telegram" | "RSS"; handle: string; parsed: number; relevant: number }
  | { ok: false; reason: string };

/**
 * "200 OK is not usable content": the candidate is fetched the way the collector fetches it
 * (the public t.me/s preview, or a discovered feed through fetchOne) and must parse at least
 * MIN_PARSED_POSTS posts of which MIN_RELEVANT_POSTS pass the pipeline's relevance gate.
 */
async function adoptionTest(
  c: DiscoveryCandidate,
  relevantText: (text: string) => boolean,
): Promise<Adoption> {
  const judge = (platform: "Telegram" | "RSS", handle: string, posts: FetchedPost[]): Adoption => {
    const relevant = posts.filter((p) => relevantText(p.text)).length;
    if (posts.length < MIN_PARSED_POSTS)
      return { ok: false, reason: `only ${posts.length} parsed posts, ${MIN_PARSED_POSTS} needed` };
    if (relevant < MIN_RELEVANT_POSTS)
      return { ok: false, reason: `${posts.length} parsed posts, none relevant` };
    return { ok: true, platform, handle, parsed: posts.length, relevant };
  };
  if (c.platform === "Telegram") {
    const r = await fetchOne(
      { platform: "Telegram", handle: c.handle },
      { timeoutMs: FETCH_TIMEOUT_MS },
    );
    return r.ok ? judge("Telegram", c.handle, r.posts) : { ok: false, reason: r.error };
  }
  const host = c.key;
  const urls = feedUrls(await pageText(`https://${host}/`), host);
  let reason = "no feed found";
  for (const url of urls) {
    const r = await fetchOne(
      { platform: "RSS", handle: url },
      { timeoutMs: FETCH_TIMEOUT_MS, fetchHandle: fetchThirdParty, fetchLink: fetchThirdParty },
    );
    const verdict = r.ok ? judge("RSS", url, r.posts) : { ok: false as const, reason: r.error };
    if (verdict.ok) return verdict;
    reason = verdict.reason;
  }
  return { ok: false, reason };
}

export async function runSourceDiscovery(
  opts: { now?: Date; maxAdd?: number; maxTests?: number } = {},
): Promise<SourceDiscoveryReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("source_discovery")) return skipped("switched off");
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();

  const store = await services.backend.documents();
  const sources = new LocalSourceRepository();
  const dispatches = new LocalDispatchRepository();
  const drones = new LocalDroneRepository();
  await Promise.all([sources.attach(store), dispatches.attach(store), drones.attach(store)]);

  // Without the ledger the loop cannot tell a source an analyst removed from one it never found.
  let events;
  try {
    events = await services.ledger.byActions(
      ["source_discovered", "source_discovery_withdrawn"],
      EVENTS_READ,
    );
  } catch (e) {
    console.error("[sources:discover] could not read the ledger", e);
    return skipped("ledger unreadable");
  }

  const report: SourceDiscoveryReport = {
    ran: true,
    reason: "ok",
    added: [],
    withdrawn: [],
    confirmed: [],
    declined: [],
  };
  const archive = dispatches.list();

  // 1. Probation: judge the sources this loop added, and only those.
  const yields = yieldBySource(archive);
  for (const s of sources.list()) {
    if (!s.discovered) continue;
    const verdict = probationVerdict(s, yields.get(s.id), now.getTime());
    if (verdict.action === "confirm") {
      sources.update(s.id, { discovered: { ...s.discovered, confirmedAt: at } });
      report.confirmed.push(s.id);
    } else if (verdict.action === "withdraw") {
      // No `disabledReason`: that field is what makes the weekly probe re-enable a source.
      sources.update(s.id, {
        autoSync: false,
        discovered: { ...s.discovered, withdrawnAt: at, withdrawnReason: verdict.reason },
      });
      report.withdrawn.push(s.id);
      await recordAutonomyEvent({
        action: "source_discovery_withdrawn",
        actor: ACTOR,
        actorKind: "system",
        targetCollection: "sources",
        targetId: s.id,
        category: DISCOVERY_CATEGORY,
        verdict: "withdrawn",
        before: { autoSync: s.autoSync !== false, discovered: s.discovered },
        after: { autoSync: false, withdrawnReason: verdict.reason },
        reason: `${s.name}: ${verdict.reason}`,
        reversible: true,
      });
    }
  }

  // 2. Candidates, minus what an analyst removed and what was turned down lately.
  const present = new Set(sources.list().map((s) => s.id));
  const exclusions = discoveryExclusions(events, present, now.getTime());
  const excluded = new Set([...exclusions.removed, ...exclusions.declined.keys()]);
  const cap = loopCap(events, now, { max: MAX_ADDS_PER_RUN });
  const maxAdd = opts.maxAdd ?? cap.cap;
  console.log(`[sources:discover] cap ${cap.cap} of ${MAX_ADDS_PER_RUN} (${cap.reason})`);
  const candidates = findCandidates(archive, sources.list(), {
    now: now.getTime(),
    excludedKeys: excluded,
    seedSources: SEED_SOURCES,
  });
  const pattern = buildCatalogPattern(drones.list());
  const relevantText = (text: string) => DRONE_HINT.test(text) || (pattern?.test(text) ?? false);

  let tests = 0;
  for (const c of candidates) {
    if (report.added.length >= maxAdd || tests >= (opts.maxTests ?? MAX_TESTS_PER_RUN)) break;
    tests++;
    const test = await adoptionTest(c, relevantText);
    if (!test.ok) {
      report.declined.push(c.key);
      await recordAutonomyEvent({
        action: "source_discovery_withdrawn",
        actor: ACTOR,
        actorKind: "system",
        targetCollection: "sources",
        targetId: `candidate:${c.key}`,
        category: DISCOVERY_CATEGORY,
        verdict: "declined",
        after: { key: c.key, declined: true, reason: test.reason },
        reason: `${c.handle} cited ${c.citations} times by ${c.citedBy.join(", ")}; not adopted: ${test.reason}`,
        reversible: false,
      });
      continue;
    }
    const slug = c.key.replace(/^tg:/, "tg-").replace(/[^a-z0-9]+/g, "-");
    const id = `discovered-${slug}`;
    if (present.has(id)) continue;
    const probationUntil = new Date(now.getTime() + PROBATION_MS).toISOString();
    const source: MonitoredSource = {
      id,
      name: c.platform === "Telegram" ? c.handle : c.key,
      platform: test.platform,
      handle: test.handle,
      domain: "Multi",
      notes: "",
      autoSync: true,
      discovered: {
        at,
        citations: c.citations,
        citedBy: c.citedBy,
        sample: c.sample,
        probationUntil,
      },
    };
    sources.add(source);
    present.add(id);
    report.added.push(id);
    await recordAutonomyEvent({
      action: "source_discovered",
      actor: ACTOR,
      actorKind: "system",
      targetCollection: "sources",
      targetId: id,
      category: DISCOVERY_CATEGORY,
      before: null,
      after: {
        key: c.key,
        platform: test.platform,
        handle: test.handle,
        autoSync: true,
        discovered: source.discovered,
      },
      reason:
        `cited ${c.citations} times by ${c.outlets} independent outlets (${c.citedBy.join(", ")}); ` +
        `fetch test parsed ${test.parsed} posts, ${test.relevant} relevant`,
      reversible: true,
    });
  }

  await sources.flush();
  report.reason =
    `${report.added.length} added, ${report.withdrawn.length} withdrawn, ` +
    `${report.confirmed.length} confirmed, ${report.declined.length} turned down ` +
    `(${candidates.length} candidates)`;
  return report;
}

/**
 * What the Sources page's discovery panel shows: the loop's own counting rules over stored posts,
 * sources and ledger events. Nothing is fetched and nothing is written (no `flush`).
 */
export async function readDiscoveryView(now = new Date()): Promise<DiscoveryPanelView> {
  const services = serverServices();
  const events = await services.ledger.byActions(
    ["source_discovered", "source_discovery_withdrawn"],
    EVENTS_READ,
  );
  const store = await services.backend.documents();
  const sources = new LocalSourceRepository();
  const dispatches = new LocalDispatchRepository();
  await Promise.all([sources.attach(store), dispatches.attach(store)]);
  return {
    enabled: autonomySwitchEnabled("source_discovery"),
    ...discoveryView({
      dispatches: dispatches.list(),
      sources: sources.list(),
      seedSources: SEED_SOURCES,
      events,
      now: now.getTime(),
    }),
  };
}
