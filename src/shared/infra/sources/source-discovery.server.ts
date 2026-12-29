import { yieldBySource } from "@/entities/source/cadence";
import {
  PROBATION_MS,
  byWorth,
  discoveryExclusions,
  fetchTestFailure,
  findCandidates,
  onePerSite,
  probationVerdict,
  sameKeyOrSite,
  sameSite,
  type DiscoveryCandidate,
  type FetchTestCount,
} from "@/entities/source/discovery";
import { discoveryView } from "@/entities/source/discovery-view";
import { SEED_SOURCES } from "@/entities/source/seed";
import type { MonitoredSource } from "@/entities/source/types";
import { loopCap } from "@/shared/infra/autonomy/loop-cap";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import type { Drone } from "@/entities/drone/types";
import { catalogueOf } from "@/shared/infra/catalog-view";
import { DRONE_HINT } from "@/shared/infra/ingest/ingest-relevance";
import { serverServices } from "@/shared/infra/server-services.server";
import {
  LocalDispatchRepository,
  LocalDroneRepository,
  LocalSourceRepository,
} from "@/shared/infra/storage/local-repository";
import type { DiscoveryPanelView } from "./source-discovery.functions";
import { FETCH_TIMEOUT_MS, fetchOne, type FetchedPost } from "./fetch-posts";
import { mapWithConcurrency } from "./pool";
import { fetchThirdParty } from "./safe-fetch.server";

/**
 * The loop that finds its own sources. A channel or outlet that enough independent monitored
 * outlets cite in drone-relevant posts is fetched through the real collector; if it yields enough
 * posts, on topic and naming systems (`fetchTestFailure`), it is added as an ordinary source with a
 * `discovered` marker and a ledger event. Of those that pass in a run, the ones that name the most
 * systems are added first; the rest are candidates again the next night. An added source serves a
 * probation: zero relevant posts turn it off again (`source_discovery_withdrawn`, which
 * `markReversed` links to the addition).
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
/** Fetch tests per run, each at most five addresses, so unusable candidates clear in days. */
export const MAX_TESTS_PER_RUN = 12;
const TEST_CONCURRENCY = 4;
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
  | { ok: true; platform: "Telegram" | "RSS"; handle: string; count: FetchTestCount }
  | { ok: false; reason: string };

/**
 * Judges the posts of a fetch test. Stricter than the pipeline's gate, which must not miss a post:
 * there "EW" also matches the end of "new" and "crew", "бла" (UAV) the inside of "область" (region),
 * and a system's name the inside of a word, so half of a general news feed can pass. Here names are whole words, written as catalogued.
 */
export function topicCounter(
  drones: readonly Drone[],
): (texts: readonly string[]) => FetchTestCount {
  const names = new Set<string>();
  for (const d of drones)
    for (const n of [d.name, d.cyrillic, ...(d.aliases ?? [])])
      if (n && n.trim().length >= 4) names.add(n.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const named = names.size
    ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...names].join("|")})(?![\\p{L}\\p{N}])`, "u")
    : null;
  const namesSystem = (t: string) => named?.test(t) ?? false;
  const about = (t: string) =>
    DRONE_HINT.test(t.replace(/\p{L}ew\b/giu, " ").replace(/(?<=\p{L})бла|бла(?=\p{L})/giu, " "));
  return (texts) => ({
    parsed: texts.length,
    onTopic: texts.filter((t) => about(t) || namesSystem(t)).length,
    naming: texts.filter(namesSystem).length,
  });
}

/**
 * "200 OK is not usable content": the candidate is fetched the way the collector fetches it
 * (the public t.me/s preview, or a discovered feed through fetchOne) and must pass
 * `fetchTestFailure`.
 */
async function adoptionTest(
  c: DiscoveryCandidate,
  countTopic: ReturnType<typeof topicCounter>,
): Promise<Adoption> {
  const judge = (platform: "Telegram" | "RSS", handle: string, posts: FetchedPost[]): Adoption => {
    const count = countTopic(posts.map((p) => p.text));
    const reason = fetchTestFailure(count);
    return reason ? { ok: false, reason } : { ok: true, platform, handle, count };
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
  // A site an analyst removed stays out under its other names too. One turned down does not cover
  // them: a site without a feed can have a section that has one.
  const candidates = findCandidates(archive, sources.list(), {
    now: now.getTime(),
    excludedKeys: excluded,
    seedSources: SEED_SOURCES,
  }).filter((c) => !sameKeyOrSite(exclusions.removed, c.key));
  const countTopic = topicCounter(catalogueOf(drones));

  // Nothing is fetched while the cap is closed. Every channel is on t.me, so they go one at a time.
  const tried =
    maxAdd > 0 ? onePerSite(candidates).slice(0, opts.maxTests ?? MAX_TESTS_PER_RUN) : [];
  const tests = await mapWithConcurrency(
    tried,
    TEST_CONCURRENCY,
    (c) => adoptionTest(c, countTopic),
    {
      key: (c) => (c.platform === "Telegram" ? "t.me" : c.key),
    },
  );
  const passed: { c: DiscoveryCandidate; test: Extract<Adoption, { ok: true }> }[] = [];
  for (const [i, c] of tried.entries()) {
    const settled = tests[i];
    const test: Adoption =
      settled?.status === "fulfilled" ? settled.value : { ok: false, reason: "fetch test failed" };
    if (test.ok) passed.push({ c, test });
    else {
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
    }
  }

  passed.sort((a, b) => byWorth(a.test.count, b.test.count));
  for (const { c, test } of passed) {
    if (report.added.length >= maxAdd) break;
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
        `fetch test parsed ${test.count.parsed} posts, ${test.count.onTopic} on topic, ` +
        `${test.count.naming} naming a system in the catalogue`,
      reversible: true,
    });
  }

  await sources.flush();
  report.reason =
    `${report.added.length} added, ${report.withdrawn.length} withdrawn, ` +
    `${report.confirmed.length} confirmed, ${report.declined.length} turned down ` +
    `(${candidates.length} candidates, ${tried.length} tested, ` +
    `${passed.length - report.added.length} passed and wait)`;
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
