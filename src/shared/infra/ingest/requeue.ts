import type { RawDispatch } from "@/entities/dispatch/types";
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
  const stale = dispatches
    .list()
    .filter(isStale)
    .sort((a, b) => (b.publishedAt ?? b.createdAt).localeCompare(a.publishedAt ?? a.createdAt))
    .slice(0, limit);
  for (const d of stale)
    dispatches.update(d.id, { status: "pending", attempts: 0, error: undefined, reanalyze: true });
  return stale.length;
}

/**
 * Hand a failed post back to the queue: reset its attempt budget and error so a transient
 * failure (a timeout, a provider that has since recovered) can be retried without a pipeline
 * version bump. Only posts that still carry their text, since a stub has nothing to analyse.
 */
export function requeueFailed(dispatches: DispatchRepository, ids?: string[]): number {
  const set = ids && ids.length ? new Set(ids) : null;
  const failed = dispatches
    .list()
    .filter((d) => d.status === "failed" && !!d.text.trim() && (!set || set.has(d.id)))
    .sort((a, b) => (b.publishedAt ?? b.createdAt).localeCompare(a.publishedAt ?? a.createdAt));
  for (const d of failed)
    dispatches.update(d.id, { status: "pending", attempts: 0, error: undefined });
  return failed.length;
}
