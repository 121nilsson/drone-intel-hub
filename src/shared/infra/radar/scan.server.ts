import {
  lateMentions,
  recordOf,
  type ArchivedPost,
  type RadarMention,
} from "@/entities/radar/record";
import type { RadarRepo } from "@/shared/contracts/radar";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { again } from "./again.server";
import { computeNight } from "./night.server";

/**
 * radar:scan: records each judged post once, with the entries it is tied to, before a re-read, a
 * merge or a new gate moves them (entities/radar/record.ts has the rules). Then it computes the
 * night's result from the recorded rows, which is all the Radar page reads. The rows are kept
 * whatever becomes of the result: they cannot be written later, and it can. For the same reason a
 * post that cannot be recorded costs no other post its row: it is left out, named, and tried again
 * the next night.
 *
 * It writes no `autonomy_events` row: it decides nothing about the catalogue, a post or a source,
 * so there is nothing to undo. What a run did is its line in the job history. The rows themselves
 * have no way back either, on purpose: a recording that can be changed cannot be compared with.
 */

/** Posts read and written at a time. The first run goes through the whole archive. */
const BATCH = 1_000;
/** Posts named in the job's line when they could not be recorded. */
const NAMED = 5;

export interface RadarScanReport {
  ran: boolean;
  reason: string;
  posts: number;
  mentions: number;
  /** Of the posts, those recorded as the archive had them when the recording began. */
  backfilled: number;
  late: number;
  waiting: number;
  /** Judged posts that could not be recorded this night. */
  refused: number;
  /** What a person should look at: posts or mentions left out, or a night without a result. */
  alert?: string;
}

const skipped = (reason: string): RadarScanReport => ({
  ran: false,
  reason,
  posts: 0,
  mentions: 0,
  backfilled: 0,
  late: 0,
  waiting: 0,
  refused: 0,
});

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

interface Written<T> {
  results: T[];
  refused: { id: string; why: string }[];
}

/**
 * Writes the rows together, and one by one when that fails, so that one the database does not take
 * costs only itself. A database that does not answer is no fault of a row: `ask` waits for it and
 * throws when it stays away. A row is refused when it fails again right after an answer.
 */
async function writeEach<R, T>(
  rows: readonly R[],
  idOf: (row: R) => string,
  write: (rows: readonly R[]) => Promise<T>,
  ask: () => Promise<unknown>,
): Promise<Written<T>> {
  try {
    return { results: [await write(rows)], refused: [] };
  } catch (e) {
    console.error("[radar:scan] a batch was refused; writing it row by row", e);
  }
  const out: Written<T> = { results: [], refused: [] };
  for (const row of rows)
    try {
      out.results.push(await write([row]));
    } catch {
      await ask();
      try {
        out.results.push(await write([row]));
      } catch (e) {
        out.refused.push({ id: idOf(row), why: messageOf(e) });
      }
    }
  return out;
}

/** "2 post(s) could not be recorded: a (why), b (why)". */
const refusedText = (what: string, refused: Written<unknown>["refused"]): string =>
  `${refused.length} ${what}: ${refused
    .slice(0, NAMED)
    .map((r) => `${r.id} (${r.why})`)
    .join(", ")}${refused.length > NAMED ? ` and ${refused.length - NAMED} more` : ""}`;

/** Only posts of earlier nights: one recorded a moment ago has every entry it is tied to. */
async function addLate(
  radar: RadarRepo,
  now: string,
  limit: number,
  read: <T>(ask: () => Promise<T>) => Promise<T>,
): Promise<Written<number>> {
  const found = (await read(() => radar.tiedSince(now))).flatMap((p) =>
    lateMentions(p, p.mentioned, now, p.matchedOnly),
  );
  const out: Written<number> = { results: [], refused: [] };
  for (let i = 0; i < found.length; i += limit) {
    const wrote = await writeEach<RadarMention, number>(
      found.slice(i, i + limit),
      (m) => m.postId,
      (rows) => radar.addMentions(rows),
      () => read(() => radar.recordingBegan()),
    );
    out.results.push(...wrote.results);
    out.refused.push(...wrote.refused);
  }
  return out;
}

export async function runRadarScan(
  /**
   * `waits`: how long to wait before each new try of a read that failed. `atStart`: the server's start
   * asked for the run (plugins/radar-night.ts), which its line in the job history then says.
   */
  opts: { now?: number; batch?: number; waits?: readonly number[]; atStart?: boolean } = {},
): Promise<RadarScanReport> {
  // "off" ends the sentence: the job history reads a switched-off run from it (task-run-repo).
  if (!autonomySwitchEnabled("radar_scan")) return skipped("the radar's recording is off");
  const { radar } = serverServices();
  if (!radar.available) return skipped("no database configured");
  const now = new Date(opts.now ?? Date.now()).toISOString();
  const limit = opts.batch ?? BATCH;
  const read = <T>(ask: () => Promise<T>) => again(ask, opts.waits);
  // Asked before the first row is written, and the same for the whole run.
  const began = (await read(() => radar.recordingBegan())) ?? now;

  let posts = 0;
  let mentions = 0;
  let backfilled = 0;
  const refused: Written<unknown>["refused"] = [];
  const record = async (batch: readonly ArchivedPost[]) => {
    return radar.record(batch.flatMap((post) => recordOf(post, { now, began }) ?? []));
  };
  // By id and not "until none is left": a post that could not be recorded must not be read for ever.
  for (let after = ""; ;) {
    const batch = await read(() => radar.unrecorded(after, limit));
    if (!batch.length) break;
    const wrote = await writeEach(
      batch,
      (post) => post.id,
      record,
      () => read(() => radar.recordingBegan()),
    );
    for (const w of wrote.results) {
      posts += w.posts;
      mentions += w.mentions;
      backfilled += w.backfilled;
    }
    refused.push(...wrote.refused);
    after = batch.at(-1)!.id;
  }

  const alerts = refused.length ? [refusedText("post(s) could not be recorded", refused)] : [];
  let late = 0;
  try {
    const wrote = await addLate(radar, now, limit, read);
    late = wrote.results.reduce((n, x) => n + x, 0);
    if (wrote.refused.length)
      alerts.push(refusedText("late mention(s) could not be added, by post", wrote.refused));
  } catch (e) {
    console.error("[radar:scan] the late mentions could not be read or added", e);
    alerts.push(`The late mentions could not be read or added (${messageOf(e)})`);
  }

  const { pending, failed } = await read(() => radar.waiting());
  const recorded =
    (opts.atStart ? "At the server's start, as no stored night could be shown: " : "") +
    `${posts} post(s) recorded with ${mentions} mention(s)` +
    (backfilled
      ? `, ${backfilled} of them from the archive as it stood when the recording began`
      : "") +
    `; ${late} late mention(s) added; ${pending + failed} post(s) wait to be judged` +
    (failed ? `, ${failed} of them failed` : "") +
    (refused.length ? `; ${refused.length} post(s) could not be recorded` : "");
  const report = {
    ran: true,
    posts,
    mentions,
    backfilled,
    late,
    waiting: pending + failed,
    refused: refused.length,
  };
  const alert = () => (alerts.length ? { alert: alerts.join(". ") } : {});
  try {
    const {
      newEntries,
      mostReported,
      firsts,
      figures,
      whoSays,
      spreading,
      newTerms,
      gaps,
      unread,
    } = await computeNight(now, began, { pending, failed }, opts.waits);
    if (unread.length)
      alerts.push(
        `The night was counted without what could not be read (${unread.join(", ")}); the lists it belongs to say so`,
      );
    const technology = spreading
      ? `${spreading.rows.length} spreading part(s)`
      : `${newTerms?.rows.length ?? 0} new terms`;
    return {
      ...report,
      ...alert(),
      reason: `${recorded}; the night's result has ${newEntries.entries.length} new entries, ${newEntries.names.length} new names, ${mostReported.rows.length} most reported, ${firsts.rows.length} firsts, ${figures.rows.length} figures, ${whoSays.maker.rows.length} where the maker and others differ, ${technology} and ${gaps.rows.length} missing`,
    };
  } catch (e) {
    console.error("[radar:scan] the night's result could not be computed", e);
    alerts.unshift(
      `The rows were recorded, but the night's result could not be computed (${messageOf(e)}); the page shows an older night`,
    );
    return { ...report, ...alert(), reason: recorded };
  }
}
