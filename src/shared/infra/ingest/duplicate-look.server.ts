import { addsNothingTo } from "@/entities/dispatch/copy";
import { MIN_CHARS_FOR_DEDUPE, simHash64 } from "@/entities/dispatch/simhash";
import type { RawDispatch } from "@/entities/dispatch/types";
import { canonicalUrl } from "@/entities/dispatch/url-key";
import type { DispatchRepository } from "@/shared/contracts/repository";
import type { VerificationRepo } from "@/shared/contracts/verification-repo";
import {
  recordAutonomyEvent,
  type AutonomyEventInput,
} from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { articleNow, MAX_TRIES } from "@/shared/infra/ingest/archive-look.server";
import { TEXT_READER } from "@/shared/infra/sources/content-filters";
import { parseTelegram } from "@/shared/infra/sources/fetch-posts";
import { mapWithConcurrency } from "@/shared/infra/sources/pool";
import { safeGet } from "@/shared/infra/sources/safe-fetch.server";

/**
 * The sync's second look at the posts filed as duplicates before 2027-01-02, when a near fingerprint
 * alone made one. More than half of them were other stories (46 of 80 drawn at random, read by hand),
 * and a duplicate is stored without its text, so none was ever read. Each has its text fetched again
 * once, newest first, and is compared with the post it was filed under. One that tells something else
 * goes to the queue as a new post would; a copy stays a copy.
 *
 *  - Switch: `archive_look`, read here at call time. Off: nothing is fetched or handed back.
 *  - Record: `RawDispatch.duplicateLook` on each post, and one `duplicates_reopened` event per run that
 *    handed something back. There is no text to put back, so the event carries no undo: what such a
 *    post gives is checked and taken back as any other post's is.
 *  - Brake: PAGES_PER_RUN, the caller's `limit`, and once per post.
 */
export const PAGES_PER_RUN = 20;
const PAGE_LANES = 4;
/** No page is asked for after this long, so that slow ones cannot hold the sync. */
const PAGES_MS = 60_000;

/** Set when none is left: every duplicate stored since says what made it one (`duplicateBy`). */
let settled = false;
export const resetDuplicateLook = () => void (settled = false);

const TELEGRAM_POST = /^https:\/\/t\.me\/([A-Za-z0-9_]{3,64})\/(\d+)$/;

/** The post's text now; null when there is none to be had, undefined when it was not reached. */
async function textNow(d: RawDispatch): Promise<string | null | undefined> {
  const telegram = TELEGRAM_POST.exec(d.url);
  if (!telegram) return /^https?:\/\//i.test(d.url) ? articleNow(d.url) : null;
  // The channel's public page ending at this message. The message's own page has only a preview.
  const [, channel, message] = telegram;
  const page = await safeGet(`https://t.me/s/${channel}?before=${Number(message) + 1}`);
  if (!page.ok) return page.reason === "fetch_failed" ? undefined : null;
  return parseTelegram(page.html).find((p) => p.url === d.url)?.text ?? null;
}

export interface DuplicateLookDeps {
  dispatches: DispatchRepository;
  verification: Pick<VerificationRepo, "duplicatesNeverLookedAt">;
  text?: (d: RawDispatch) => Promise<string | null | undefined>;
  record?: (event: AutonomyEventInput) => Promise<unknown>;
  now?: string;
}

/** Looks at the next old duplicates and returns how many were handed back, at most `limit`. */
export async function lookAtDuplicates(deps: DuplicateLookDeps, limit: number): Promise<number> {
  if (settled || limit <= 0 || !autonomySwitchEnabled("archive_look")) return 0;
  const { dispatches } = deps;
  const ids = await deps.verification.duplicatesNeverLookedAt(Math.min(PAGES_PER_RUN, limit));
  if (!ids.length) {
    settled = true;
    return 0;
  }
  const stored = (wanted: readonly string[]) => {
    const set = new Set(wanted);
    return dispatches.list().filter((d) => set.has(d.id));
  };
  await dispatches.preload?.(ids);
  const filed = stored(ids).filter((d) => d.status === "duplicate");
  const holders = filed.flatMap((d) => d.duplicateOf ?? []);
  await dispatches.preload?.(holders);
  const held = new Map(stored(holders).map((d) => [d.id, d]));

  const at = deps.now ?? new Date().toISOString();
  // The same address is the same article, whatever the page says today: it would state more than the
  // stored text where that was cut, and be read as a second outlet's report. Not where the stored one
  // was dropped as irrelevant, often on a teaser: then nobody has read the article (`duplicateOfUrl`).
  const sameArticle = (d: RawDispatch) => {
    const key = canonicalUrl(d.url);
    const holder = held.get(d.duplicateOf ?? "");
    return (
      !!key && !!holder?.text && holder.status !== "irrelevant" && key === canonicalUrl(holder.url)
    );
  };
  for (const d of filed.filter(sameArticle))
    dispatches.update(d.id, {
      duplicateLook: { at, found: "copy", of: d.duplicateOf! },
      duplicateBy: "url",
    });
  const posts = filed.filter((d) => !sameArticle(d));
  const stopAt = Date.now() + PAGES_MS;
  const texts = new Map<string, string | null>();
  await mapWithConcurrency(
    posts,
    PAGE_LANES,
    async (d) => {
      if (Date.now() > stopAt) return;
      const text = await (deps.text ?? textNow)(d).catch(() => undefined);
      if (text === undefined && (d.archiveTries ?? 0) + 1 < MAX_TRIES)
        dispatches.update(d.id, { archiveTries: (d.archiveTries ?? 0) + 1 });
      else texts.set(d.id, text ?? null);
    },
    { key: (d) => (URL.canParse(d.url) ? new URL(d.url).host : d.id) },
  );

  const reopened: { id: string; of?: string; chars: number }[] = [];
  for (const d of posts) {
    const text = texts.get(d.id);
    if (text === undefined) continue;
    const of = d.duplicateOf;
    const look = (found: NonNullable<RawDispatch["duplicateLook"]>["found"]) => ({
      duplicateLook: { at, found, ...(of ? { of } : {}) },
    });
    if (!text || text.length < MIN_CHARS_FOR_DEDUPE) {
      dispatches.update(d.id, look("unreadable"));
      continue;
    }
    const contentHash = simHash64(text);
    // Its own holder first, then the newest posts: it may be a copy of another one of them.
    const copyOf = addsNothingTo(text, (of && held.get(of)?.text) || "")
      ? of
      : dispatches.duplicateOf?.(contentHash, text);
    if (copyOf) {
      dispatches.update(d.id, { ...look("copy"), duplicateOf: copyOf, duplicateBy: "text" });
      continue;
    }
    dispatches.update(d.id, {
      ...look("other_story"),
      status: "pending",
      attempts: 0,
      text,
      contentHash,
      textReader: TEXT_READER,
      duplicateOf: undefined,
    });
    reopened.push({ id: d.id, ...(of ? { of } : {}), chars: text.length });
  }
  if (!reopened.length) return 0;
  await (deps.record ?? recordAutonomyEvent)({
    action: "duplicates_reopened",
    actor: "sources:sync",
    actorKind: "system",
    targetCollection: "dispatches",
    targetId: `duplicates:${at}`,
    category: "sources:reread",
    before: { posts: reopened.map(({ id, of }) => ({ id, duplicateOf: of ?? null })) },
    after: { posts: reopened.map(({ id, chars }) => ({ id, chars })) },
    reason: `${reopened.length} of ${texts.size} post(s) filed as copies tell another story than the post they were filed under, and are queued to be read`,
    reversible: false,
  });
  return reopened.length;
}
