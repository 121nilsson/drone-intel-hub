import { lateMentions, recordOf, type RadarRecord } from "@/entities/radar/record";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { computeNight } from "./night.server";

/**
 * radar:scan: records each judged post once, with the entries it is tied to, before a re-read, a
 * merge or a new gate moves them (entities/radar/record.ts has the rules). Then it computes the
 * night's result from the recorded rows, which is all the Radar page reads. The rows are kept
 * whatever becomes of the result: they cannot be written later, and it can.
 *
 * It writes no `autonomy_events` row: it decides nothing about the catalogue, a post or a source,
 * so there is nothing to undo. What a run did is its line in the job history. The rows themselves
 * have no way back either, on purpose: a recording that can be changed cannot be compared with.
 */

/** Posts read and written at a time. The first run goes through the whole archive. */
const BATCH = 1_000;

export interface RadarScanReport {
  ran: boolean;
  reason: string;
  posts: number;
  mentions: number;
  /** Of the posts, those judged before the recording began. */
  backfilled: number;
  late: number;
  waiting: number;
  /** Why the night has no result; the recording above it was kept. */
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
});

export async function runRadarScan(
  opts: { now?: number; batch?: number } = {},
): Promise<RadarScanReport> {
  // "off" ends the sentence: the job history reads a switched-off run from it (task-run-repo).
  if (!autonomySwitchEnabled("radar_scan")) return skipped("the radar's recording is off");
  const { radar } = serverServices();
  if (!radar.available) return skipped("no database configured");
  const now = new Date(opts.now ?? Date.now()).toISOString();
  const limit = opts.batch ?? BATCH;
  // Asked before the first row is written, and the same for the whole run.
  const began = (await radar.recordingBegan()) ?? now;

  let posts = 0;
  let mentions = 0;
  let backfilled = 0;
  // By id and not "until none is left": a post that could not be recorded must not be read for ever.
  for (let after = ""; ;) {
    const batch = await radar.unrecorded(after, limit);
    if (!batch.length) break;
    const records = batch
      .map((post) => recordOf(post, { now, began }))
      .filter((r): r is RadarRecord => r !== undefined);
    const wrote = await radar.record(records);
    posts += wrote.posts;
    mentions += wrote.mentions;
    backfilled += records.filter((r) => r.post.backfilled).length;
    after = batch.at(-1)!.id;
  }

  // Only posts of earlier nights: one recorded a moment ago has every entry it is tied to.
  let late = 0;
  const found = (await radar.tiedSince(now)).flatMap((p) =>
    lateMentions(p, p.mentioned, now, p.matchedOnly),
  );
  for (let i = 0; i < found.length; i += limit)
    late += await radar.addMentions(found.slice(i, i + limit));

  const { pending, failed } = await radar.waiting();
  const recorded =
    `${posts} post(s) recorded with ${mentions} mention(s)` +
    (backfilled ? `, ${backfilled} of them judged before the recording began` : "") +
    `; ${late} late mention(s) added; ${pending + failed} post(s) wait to be judged` +
    (failed ? `, ${failed} of them failed` : "");
  const report = {
    ran: true,
    posts,
    mentions,
    backfilled,
    late,
    waiting: pending + failed,
  };
  try {
    const { newEntries, mostReported, gaps } = await computeNight(now, { pending, failed });
    const rows = [newEntries.entries, newEntries.names, mostReported.rows, gaps.rows].map(
      (list) => list.length,
    );
    return {
      ...report,
      reason: `${recorded}; the night's result has ${rows[0]} new entries, ${rows[1]} new names, ${rows[2]} most reported and ${rows[3]} missing`,
    };
  } catch (e) {
    console.error("[radar:scan] the night's result could not be computed", e);
    const why = e instanceof Error ? e.message : String(e);
    return {
      ...report,
      reason: recorded,
      alert: `The rows were recorded, but the night's result could not be computed (${why}); the page shows an older night`,
    };
  }
}
