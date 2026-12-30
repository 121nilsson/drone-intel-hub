import { postText } from "@/entities/dispatch/post-text";
import { newestFirst } from "@/entities/dispatch/post-time";
import type { RawDispatch } from "@/entities/dispatch/types";
import { ENGINE_MAKERS } from "@/entities/drone/named-part";
import type { Candidate } from "@/entities/drone/types";
import { BANDS_READER, statesBandsAnew } from "@/entities/normalization/frequency-text";
import type { DispatchRepository } from "@/shared/contracts/repository";
import { PIPELINE_VERSION } from "@/shared/infra/ingest/pipeline-version";

/** Posts per auto-sync run handed back for re-analysis, once the live queue is empty. */
export const REANALYSIS_BATCH = 25;

/** A post analysed by an older pipeline, or one that failed for good, still holding its text. */
export function isStale(d: RawDispatch): boolean {
  return (
    (d.status === "processed" || d.status === "failed") &&
    !!d.text.trim() &&
    d.pipelineVersion !== PIPELINE_VERSION &&
    !failedRecently(d)
  );
}

/**
 * The pipeline versions the stale posts were last read under, the most common first: the
 * versions the archive is in, and so what a new version is compared with before the archive is
 * re-read (reread-hold.ts).
 */
export function archiveVersions(dispatches: readonly RawDispatch[]): string[] {
  const counts = new Map<string, number>();
  for (const d of dispatches)
    if (d.status === "processed" && d.pipelineVersion && isStale(d))
      counts.set(d.pipelineVersion, (counts.get(d.pipelineVersion) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0])).map(([v]) => v);
}

/** How long a post that failed for good rests before the stale sweep tries it once more. */
export const FAILED_RETRY_MS = 7 * 24 * 3_600_000;

/**
 * A failure for good under this very version would fail the same way again, so the sweep leaves
 * it alone. Not for ever: what failed may have been a provider's bad week and not the post, and
 * nothing else hands it back without a person, so it gets one more try a week.
 */
function failedRecently(d: RawDispatch): boolean {
  if (d.status !== "failed" || d.failedUnder !== PIPELINE_VERSION) return false;
  const at = d.failedAt ? Date.parse(d.failedAt) : Number.NaN;
  return !Number.isFinite(at) || Date.now() - at < FAILED_RETRY_MS;
}

/**
 * Hand up to `limit` stale posts back to the queue, newest first: recent reporting matters most
 * to the briefing. They are processed by the same leased, outage-aware processPending as new posts,
 * which replaces their earlier contribution (see retractContribution) once the new run succeeds.
 */
export function requeueStale(dispatches: DispatchRepository, limit: number): number {
  // Not a post the look at the archive found nothing in under this version (archive-look.server.ts): the look is
  // there so that not every old post is read again.
  const due = (d: RawDispatch) =>
    isStale(d) &&
    !(d.archiveLook?.found === "nothing" && d.archiveLook.version === PIPELINE_VERSION);
  const stale = newestFirst(dispatches.list().filter(due)).slice(0, limit);
  for (const d of stale)
    dispatches.update(d.id, { status: "pending", attempts: 0, error: undefined, reanalyze: true });
  return stale.length;
}

/** Words of a report on what is inside a system: electronics, or a maker of engines or electronics. */
const NAMES_PARTS = new RegExp(
  [
    String.raw`(?:electronic|foreign|western|chinese) components?|microchips?|microcontrollers?|microelectronics`,
    String.raw`м[иі]кросхем\p{L}*|м[иі]кроконтрол+ер\p{L}*|(?:[еэ]лектронн|іноземн|иностранн)\p{L}* компонент\p{L}*`,
    String.raw`Jetson|Raspberry Pi|STM32\p{L}?\d*|Texas Instruments|Analog Devices|STMicroelectronics|NVIDIA|Infineon|NXP|Xilinx|u-blox|Kometa|Комета`,
    ENGINE_MAKERS,
  ]
    .map((words) => `(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`)
    .join("|"),
  "iu",
);

/**
 * A post read under the present version by a reading that lost its parts: until 2026-12-25 every part
 * a model named was dropped, and the version was not raised for the fix, so the stale sweep passes
 * these by. Such a reading has no item counts (reply-items.ts). Once per post, and only one that
 * names electronics or a maker of engines: 64 of the 2,542 read by then.
 */
export function lostItsParts(d: RawDispatch): boolean {
  return (
    d.status === "processed" &&
    d.pipelineVersion === PIPELINE_VERSION &&
    !d.partsRequeuedAt &&
    !!d.analysis &&
    d.analysis.engine !== "heuristic" &&
    !d.analysis.replyItems &&
    // Without `postText`'s own headers, which name the image reader's provider ("nvidia/...").
    [d.text, ...(d.imageText ?? []).map((i) => i.text)].some((t) => NAMES_PARTS.test(t))
  );
}

/** Hand up to `limit` such posts back, newest first, as the stale sweep does. */
export function requeueForParts(
  dispatches: DispatchRepository,
  limit: number,
  at = new Date().toISOString(),
): number {
  const due = newestFirst(dispatches.list().filter(lostItsParts)).slice(0, Math.max(0, limit));
  for (const d of due)
    dispatches.update(d.id, {
      status: "pending",
      attempts: 0,
      error: undefined,
      reanalyze: true,
      partsRequeuedAt: at,
    });
  return due.length;
}

/**
 * A post whose frequencies the reader now reads otherwise than when the post was read: until
 * 2026-12-29 a span was read as its two ends, and "МГц" and "ГГц" were not read at all. 34 of the 44
 * posts that stated a frequency by then. The version it is read with goes on the post
 * (`bandsReader`), so it is handed back once.
 */
export function bandsReadBefore(d: RawDispatch): boolean {
  return (
    d.status === "processed" &&
    (d.bandsReader ?? 1) < BANDS_READER &&
    !!d.text.trim() &&
    statesBandsAnew(postText(d))
  );
}

/** Hand up to `limit` of these posts back, newest first, as the stale sweep does. */
export function requeueForBands(
  dispatches: DispatchRepository,
  misread: readonly RawDispatch[],
  limit: number,
): number {
  const due = newestFirst([...misread]).slice(0, Math.max(0, limit));
  for (const d of due)
    dispatches.update(d.id, { status: "pending", attempts: 0, error: undefined, reanalyze: true });
  return due.length;
}

/** How often one post is handed back because a model did not answer; after that it stays as read. */
export const MAX_DEGRADED_REREADS = 4;
/** The rest before the first hand-back; each later one waits four times longer (1, 4, 16, 64 h). */
export const DEGRADED_REREAD_WAIT_MS = 3_600_000;

/** One post handed back by requeueDegraded, with its mark as it stood before. */
export interface DegradedRequeue {
  id: string;
  at: string;
  notes: string[];
  rereads: number;
}

type DegradedMark = NonNullable<RawDispatch["degradedRead"]>;

const FALLBACK_NOTE = /tier-[12] AI unavailable — [\p{L}\d ]+/gu;

/**
 * The mark of posts whose current reading is a fallback filed before there was a mark
 * (2026-12-19): the note stands in the candidate's rationale. Only for a post last read under
 * another pipeline version: every reading under this one writes the mark or takes it off, so a
 * post gets this one hand-back and is then judged by its own mark.
 */
function unmarkedFallbacks(
  dispatches: readonly RawDispatch[],
  candidates: readonly Candidate[],
): ReadonlyMap<string, DegradedMark> {
  const noted = new Map<string, DegradedMark>();
  for (const c of candidates) {
    const notes = c.extraction.rationale?.match(FALLBACK_NOTE);
    if (notes) noted.set(c.id, { at: c.createdAt, notes: [...new Set(notes)], rereads: 0 });
  }
  const out = new Map<string, DegradedMark>();
  if (!noted.size) return out;
  for (const d of dispatches) {
    if (d.degradedRead || d.pipelineVersion === PIPELINE_VERSION) continue;
    const id = d.candidateIds?.find((x) => noted.has(x));
    if (id) out.set(d.id, noted.get(id)!);
  }
  return out;
}

/** When a post read without the model it was owed may be handed back; undefined when never. */
export function degradedRereadDueAt(
  d: RawDispatch,
  mark: DegradedMark | undefined = d.degradedRead,
): number | undefined {
  if (d.status !== "processed" || !mark || !d.text.trim()) return undefined;
  if (mark.rereads >= MAX_DEGRADED_REREADS) return undefined;
  const at = Date.parse(mark.at);
  if (!Number.isFinite(at)) return undefined;
  return at + DEGRADED_REREAD_WAIT_MS * 4 ** mark.rereads;
}

/**
 * Hand up to `limit` posts back whose reading is a fallback (a model was owed and did not answer),
 * newest first. Not a judgement on the failure's kind: a provider that hangs reads as a timeout,
 * not as an outage, and the post would otherwise keep the heuristic reading for good. The brake is
 * the wait, which grows, and MAX_DEGRADED_REREADS; during an outage the post simply stays pending
 * (processPending). The earlier contribution is replaced once the new reading succeeds.
 * `candidates` adds the fallback readings filed before the mark existed (unmarkedFallbacks).
 */
export function requeueDegraded(
  dispatches: DispatchRepository,
  limit: number,
  now = Date.now(),
  candidates: readonly Candidate[] = [],
): DegradedRequeue[] {
  const all = dispatches.list();
  const unmarked = unmarkedFallbacks(all, candidates);
  const markOf = (d: RawDispatch) => d.degradedRead ?? unmarked.get(d.id);
  const due = newestFirst(
    all.filter((d) => {
      const at = degradedRereadDueAt(d, markOf(d));
      return at !== undefined && at <= now;
    }),
  ).slice(0, Math.max(0, limit));
  // The mark as it stood, taken before the update: a repository may change the row in place.
  const out = due.map((d) => ({ id: d.id, ...markOf(d)! }));
  for (const d of out)
    dispatches.update(d.id, {
      status: "pending",
      attempts: 0,
      error: undefined,
      reanalyze: true,
      degradedRead: { at: d.at, notes: d.notes, rereads: d.rereads + 1 },
    });
  return out;
}

/**
 * Hand a failed post back to the queue: reset its attempt budget and error so a transient
 * failure (a timeout, a provider that has since recovered) can be retried without a pipeline
 * version bump. Only posts that still carry their text, since a stub has nothing to analyse.
 */
export function requeueFailed(dispatches: DispatchRepository, ids?: string[]): number {
  const set = ids && ids.length ? new Set(ids) : null;
  const failed = newestFirst(
    dispatches
      .list()
      .filter((d) => d.status === "failed" && !!d.text.trim() && (!set || set.has(d.id))),
  );
  for (const d of failed)
    dispatches.update(d.id, { status: "pending", attempts: 0, error: undefined });
  return failed.length;
}
