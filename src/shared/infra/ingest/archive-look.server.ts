import { MIN_CHARS_FOR_DEDUPE, simHash64 } from "@/entities/dispatch/simhash";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  HEADLINE_MEASURES,
  headlineMeasures,
  inCatalogueScope,
} from "@/entities/drone/headline-count";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type { Drone } from "@/entities/drone/types";
import type { DispatchRepository } from "@/shared/contracts/repository";
import type { VerificationRepo } from "@/shared/contracts/verification-repo";
import { extractArticleText } from "@/shared/infra/article.server";
import {
  recordAutonomyEvent,
  type AutonomyEventInput,
} from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { HeuristicExtractor } from "@/shared/infra/heuristic-ai";
import { figuresOf } from "@/shared/infra/heuristics/figures";
import { PIPELINE_VERSION } from "@/shared/infra/ingest/pipeline-version";
import { isStale } from "@/shared/infra/ingest/requeue";
import { mapWithConcurrency } from "@/shared/infra/sources/pool";
import { safeGet } from "@/shared/infra/sources/safe-fetch.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDispatchRepository } from "@/shared/infra/storage/local-repository";

/**
 * The sync's second look at the archive: finds the old posts worth reading again, without a model.
 *
 * The sweep that re-reads posts of an older pipeline version (`requeueStale`) sees the sync's window,
 * the newest 3,000 posts. On 2026-12-30 all of those had the present version, and the 11,681 older
 * ones it was meant for were never handed back. Reading them all costs about half a week's output
 * tokens, and most state no figure. So each is looked at once, newest first, and handed back when
 *
 *  - its article, fetched again, states a measured figure the stored text lacks, or shows that a
 *    stored line with a figure had its middle cut out: until 2026-12-30 the page filter cut a quarter of the text away and
 *    joined what was left, and lists and tables were not read; or
 *  - an older pipeline version read it, and today's heuristics read a headline figure in it that its
 *    system lacks. The present version ran the same heuristics, and would file the same again.
 *
 * Neither files anything: the post goes back to the queue, and the pipeline and the verifier decide.
 *
 *  - Switch: `archive_look`, read here at call time. Off: nothing is looked at or handed back.
 *  - Record: `RawDispatch.archiveLook` on each post, and one `archive_posts_requeued` event per run
 *    that handed something back. The new reading replaces the post's machine claims as any
 *    re-analysis does, and an analyst's review keeps its place.
 *  - Way back: a replaced text is kept on the post, and the event's row on the Ledger page puts the
 *    run's texts back and has the posts read again (`restoreArchiveTexts`).
 *  - Brake: LOOKS_PER_RUN, PAGES_PER_RUN, the caller's `limit`, once per post, and the hold on
 *    re-reading the archive under a new version (`mayRereadStale`, evaluation/reread-hold.ts).
 */
export const LOOKS_PER_RUN = 60;
/** Pages fetched per run, a few at a time and one per host. */
export const PAGES_PER_RUN = 20;
const PAGE_LANES = 4;
/** No page is asked for after this long: twenty slow ones of one host would hold the sync for minutes. */
const PAGES_MS = 60_000;
/** A page that could not be fetched this many times is given up, and the post judged without it. */
export const MAX_TRIES = 3;

/** Shorter than this was a feed's teaser or a chat message, not an article read behind its link. */
const ARTICLE_CHARS = 900;
/** A paragraph long enough to tell one article from another. */
const TELLING_CHARS = 60;

/** Set when no post is left to look at: every new post is stamped with the reader that read it. */
let settled = false;
export const resetArchiveLook = () => void (settled = false);

const fold = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

const isArticle = (d: RawDispatch): boolean =>
  d.text.length >= ARTICLE_CHARS &&
  /^https:\/\//i.test(d.url) &&
  URL.canParse(d.url) &&
  !/^https:\/\/(?:t\.me|telegram\.me)\//i.test(d.url);

/** A short line that tells the reader's time, not the system's: "5 min read", "Published 3 hours ago". */
const PAGE_TIME = /(?<!\p{L})(?:read|reading|ago|читання|чтения|тому|назад)(?!\p{L})/iu;
const figureKeys = (text: string) =>
  new Set(
    figuresOf(
      text
        .split("\n")
        .filter((l) => l.length > 80 || !PAGE_TIME.test(l))
        .join("\n"),
    ).map((f) => `${f.value}|${f.unit}`),
  );
const moneyKeys = (text: string) =>
  new Set([...text.matchAll(/[$€£₴₽]\s?\d+(?:[.,]\d+)*/g)].map((m) => m[0].replace(/\s/g, "")));
const MONEY = /[$€£₴₽]\s?\d/;

/**
 * Whether the page still carries the article the post was collected from: at least half of its longer
 * paragraphs. An address can lead to a paywall or another story by now.
 */
export function sameArticle(stored: string, fetched: string): boolean {
  const page = fold(fetched);
  const told = stored
    .split(/\n+/)
    .map(fold)
    .filter((p) => p.length >= TELLING_CHARS);
  return told.length > 0 && told.filter((p) => page.includes(p)).length * 2 >= told.length;
}

/**
 * The article's text now, when it states a measured figure the stored text does not, or when a stored
 * line with a figure has its beginning and its end on the page and not the whole: the old filter cut out
 * the middle and joined two sentences. Two confirmed prices of $20,000 rested on such a line, and the
 * article says $35,000. A caption or a teaser is not on the page at all and is no reason.
 *
 * Never a text that lost a figure the stored one has (outside such a garbled line): a page can be half
 * behind a paywall by now.
 */
export function betterText(stored: string, fetched: string | null): string | undefined {
  if (!fetched || !sameArticle(stored, fetched)) return undefined;
  const page = fold(fetched);
  const garbled = (line: string) => {
    const p = fold(line);
    return (
      p.length >= TELLING_CHARS &&
      !page.includes(p) &&
      page.includes(p.slice(0, 25)) &&
      page.includes(p.slice(-25))
    );
  };
  // The headline is left out: a page's own differs from the feed's.
  const [headline = "", ...lines] = stored.split(/\n+/);
  const joined = lines.filter(garbled);
  const now = figureKeys(fetched);
  const kept = [headline, ...lines.filter((l) => !joined.includes(l))].join("\n");
  if ([...figureKeys(kept)].some((f) => !now.has(f))) return undefined;
  const prices = moneyKeys(fetched);
  if ([...moneyKeys(kept)].some((m) => !prices.has(m))) return undefined;
  const had = figureKeys(stored);
  return [...now].some((f) => !had.has(f)) ||
    joined.some((l) => figureKeys(l).size > 0 || MONEY.test(l))
    ? fetched
    : undefined;
}

/** Whether the heuristics read a headline measure here for a catalogue system that holds none of it. */
export async function statesMissingFigure(
  text: string,
  drones: readonly Drone[],
  extractor = new HeuristicExtractor(1),
): Promise<boolean> {
  if (!figuresOf(text).length) return false;
  const read = await extractor.extract(text, [...drones]);
  return (read.systemExtractions ?? []).some((s) => {
    const drone = s.matchId ? drones.find((d) => d.id === s.matchId) : undefined;
    if (!drone || !inCatalogueScope(drone)) return false;
    const { held } = headlineMeasures(drone);
    return s.specs.some((spec) => {
      const measure = attributeSemantic(spec);
      return HEADLINE_MEASURES.has(measure) && !held.has(measure);
    });
  });
}

/** The article behind an address; null when the page has none, undefined when it was not reached. */
export const articleNow = async (url: string): Promise<string | null | undefined> => {
  // Feed addresses were stored with their ampersands escaped.
  const page = await safeGet(url.replace(/&(?:#0?38|amp);/gi, "&"));
  if (page.ok) return extractArticleText(page.html, page.url);
  // A name that does not resolve reads as a private host, and that passes too.
  return page.reason === "fetch_failed" || page.reason === "private_host" ? undefined : null;
};

export interface ArchiveLookDeps {
  dispatches: DispatchRepository;
  verification: Pick<VerificationRepo, "postsNeverLookedAt">;
  drones: readonly Drone[];
  mayRereadStale: () => Promise<boolean>;
  /** The article behind an address: null when there is none, undefined when it was not reached. */
  article?: (url: string) => Promise<string | null | undefined>;
  record?: (event: AutonomyEventInput) => Promise<unknown>;
  now?: string;
}

/** Looks at the next posts of the archive and returns how many were handed back, at most `limit`. */
export async function lookAtArchive(deps: ArchiveLookDeps, limit: number): Promise<number> {
  if (settled || limit <= 0 || !autonomySwitchEnabled("archive_look")) return 0;
  const { dispatches, drones } = deps;
  const ids = await deps.verification.postsNeverLookedAt(LOOKS_PER_RUN);
  if (!ids.length) {
    settled = true;
    return 0;
  }
  await dispatches.preload?.(ids);
  const wanted = new Set(ids);
  let posts = dispatches.list().filter((d) => wanted.has(d.id) && d.status === "processed");
  // Held is not done: such a post is left unmarked and looked at when the hold ends.
  if (posts.some(isStale) && !(await deps.mayRereadStale()))
    posts = posts.filter((d) => !isStale(d));

  const pages = new Map<string, string>();
  const articles = posts.filter(isArticle);
  // Left unmarked, and looked at another time, until its page was asked for.
  const waiting = new Set(articles.map((d) => d.id));
  const stopAt = Date.now() + PAGES_MS;
  await mapWithConcurrency(
    articles.slice(0, PAGES_PER_RUN),
    PAGE_LANES,
    async (d) => {
      if (Date.now() > stopAt) return;
      const page = await (deps.article ?? articleNow)(d.url).catch(() => undefined);
      if (page === undefined && (d.archiveTries ?? 0) + 1 < MAX_TRIES) {
        dispatches.update(d.id, { archiveTries: (d.archiveTries ?? 0) + 1 });
        return;
      }
      const better = betterText(d.text, page ?? null);
      if (better) pages.set(d.id, better);
      waiting.delete(d.id);
    },
    { key: (d) => new URL(d.url).host },
  );

  const at = deps.now ?? new Date().toISOString();
  const extractor = new HeuristicExtractor(1);
  // One text the heuristics fail on must not stop every later run at the same post.
  const readsMissingFigure = async (d: RawDispatch) => {
    try {
      return await statesMissingFigure(d.text, drones, extractor);
    } catch (e) {
      console.error(`[sources:sync] could not look at the old post ${d.id}`, e);
      return false;
    }
  };
  const handed: { id: string; why: "article" | "figure"; chars: [number, number] }[] = [];
  for (const d of posts) {
    if (handed.length >= limit) break;
    if (waiting.has(d.id)) continue;
    const text = pages.get(d.id);
    // One post at a time: reading a long one takes a tenth of a second on a slow server.
    await new Promise((resolve) => setImmediate(resolve));
    const why = text
      ? "article"
      : isStale(d) && (await readsMissingFigure(d))
        ? "figure"
        : undefined;
    dispatches.update(d.id, {
      archiveLook: {
        at,
        found: why ?? "nothing",
        version: PIPELINE_VERSION,
        ...(text ? { before: d.text } : {}),
      },
      ...(text
        ? {
            text,
            // Cleared or flagged on a text it no longer has: the new one is scanned as any other.
            injectionReview: undefined,
            injectionSuspect: undefined,
            contentHash: text.length >= MIN_CHARS_FOR_DEDUPE ? simHash64(text) : d.contentHash,
          }
        : {}),
      ...(why
        ? { status: "pending" as const, attempts: 0, error: undefined, reanalyze: true }
        : {}),
    });
    if (why) handed.push({ id: d.id, why, chars: [d.text.length, (text ?? d.text).length] });
  }
  if (!handed.length) return 0;
  await (deps.record ?? recordAutonomyEvent)({
    action: "archive_posts_requeued",
    actor: "sources:sync",
    actorKind: "system",
    targetCollection: "dispatches",
    targetId: `archive:${at}`,
    category: "sources:reread",
    before: { posts: handed.map((h) => ({ id: h.id, chars: h.chars[0] })) },
    after: { posts: handed.map((h) => ({ id: h.id, why: h.why, chars: h.chars[1] })) },
    reason: `${handed.length} old post(s) are queued to be read again: ${handed.filter((h) => h.why === "article").length} whose article states a figure the stored text lacked or had garbled, ${handed.filter((h) => h.why === "figure").length} with a figure for a system that has none`,
    // A post read again on the text it had has nothing to put back.
    reversible: handed.some((h) => h.why === "article"),
  });
  return handed.length;
}

/**
 * The owner's way back from one run, from its Ledger row: every post still on the text that run gave
 * it gets its earlier one back, and is read again on it. It is not looked at another time.
 */
export async function restoreArchiveTexts(
  targetId: string,
): Promise<{ withdrawn: boolean; reason: string }> {
  const { ledger } = serverServices();
  const page = await ledger.page({
    actions: ["archive_posts_requeued"],
    target: targetId,
    limit: 1,
  });
  const after = page.events[0]?.after as { posts?: { id: string; why: string }[] } | null;
  const ids = (after?.posts ?? []).flatMap((p) => (p.why === "article" ? [p.id] : []));
  if (!ids.length) return { withdrawn: false, reason: "this run replaced no text" };
  const at = targetId.replace(/^archive:/, "");
  // A sync can write the same post meanwhile, so what is left after one pass is tried once more.
  const first = await restorePass(ids, at);
  const second = first.left.length ? await restorePass(first.left, at) : first;
  const restored = first.due.filter((id) => !second.left.includes(id));
  if (!restored.length)
    return { withdrawn: false, reason: second.failure ?? "none of its texts is in use" };
  await recordAutonomyEvent({
    action: "archive_texts_restored",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "dispatches",
    targetId,
    category: "sources:reread",
    before: { text: "fetched again" },
    after: {
      text: "as collected",
      posts: restored,
      ...(second.left.length ? { left: second.left } : {}),
    },
    reason: `${restored.length} post(s) have their earlier text back and are queued to be read again${second.left.length ? `; ${second.left.length} could not be written (${second.failure ?? "changed meanwhile"})` : ""}`,
    reversible: false,
  });
  return { withdrawn: true, reason: `${restored.length} of ${first.due.length} post(s) restored` };
}

/** Gives the posts their text back; `left` are those the database still holds with the run's text. */
async function restorePass(
  ids: string[],
  at: string,
): Promise<{ due: string[]; left: string[]; failure?: string }> {
  const failures: string[] = [];
  const stillOnIt = async (write: boolean): Promise<string[]> => {
    const dispatches = new LocalDispatchRepository();
    await dispatches.attach(await serverServices().backend.documents());
    const off = dispatches.onStorageError((message) => failures.push(message));
    try {
      await dispatches.preload(ids);
      const wanted = new Set(ids);
      const due = dispatches
        .list()
        .filter((d) => wanted.has(d.id) && d.archiveLook?.at === at && d.archiveLook.before);
      const found = due.map((d) => d.id);
      if (write) {
        for (const d of due) dispatches.update(d.id, restoredText(d, d.archiveLook!.before!));
        await dispatches.flush();
      }
      return found;
    } finally {
      off();
    }
  };
  const due = await stillOnIt(true);
  const left = failures.length ? await stillOnIt(false) : [];
  return { due, left, ...(failures[0] ? { failure: failures[0] } : {}) };
}

/** What puts a post back on the text it had, and in the queue to be read on it. */
export const restoredText = (d: RawDispatch, before: string): Partial<RawDispatch> => ({
  text: before,
  contentHash: before.length >= MIN_CHARS_FOR_DEDUPE ? simHash64(before) : d.contentHash,
  archiveLook: { at: d.archiveLook!.at, found: "restored", version: PIPELINE_VERSION },
  injectionReview: undefined,
  injectionSuspect: undefined,
  status: "pending",
  attempts: 0,
  error: undefined,
  reanalyze: true,
});
