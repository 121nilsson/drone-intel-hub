import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { mediaStore } from "./select.server";

/** An asset younger than this is never taken: the post that will refer to it may still be written. */
const GRACE_MS = 24 * 3_600_000;
/** Assets deleted in one run. */
const MAX_REMOVED_PER_RUN = 500;
const CHUNK = 200;

export interface SweepReport {
  ran: boolean;
  reason: string;
  removed: number;
  bytes: number;
  /** Files on disk with no record. Left alone: the store cannot say how old they are. */
  unrecorded: number;
  /** Files of images already marked removed, deleted now. */
  leftovers: number;
}

const skipped = (reason: string): SweepReport => ({
  ran: false,
  reason,
  removed: 0,
  bytes: 0,
  unrecorded: 0,
  leftovers: 0,
});

/**
 * Deletes the bytes of assets no post refers to. The record stays, marked removed by "sweep", so a
 * picture a post carries again is stored again (and restored) and the history stays whole. An
 * analyst's removal is a different mark and is never touched here.
 */
export async function runMediaSweep(opts: { now?: number } = {}): Promise<SweepReport> {
  if (!autonomySwitchEnabled("media_collection")) return skipped("media collection is off");
  const store = mediaStore();
  if (!store.available) return skipped(store.unavailable ?? "no media store");
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const media = services.media;
  const now = opts.now ?? Date.now();
  const at = new Date(now).toISOString();

  const ids = await media.orphans(new Date(now - GRACE_MS).toISOString(), MAX_REMOVED_PER_RUN);
  const records = new Map((await media.getMany(ids)).map((a) => [a.id, a]));
  let removed = 0;
  let bytes = 0;
  for (const id of ids) {
    // The record first: a file whose record says removed is never served, the other order could
    // leave a record that points at nothing.
    await media.markRemoved(id, "sweep", at);
    await store.remove(id);
    removed++;
    bytes += records.get(id)?.bytes ?? 0;
  }

  const onDisk = await store.list();
  let unrecorded = 0;
  let leftovers = 0;
  for (let i = 0; i < onDisk.length; i += CHUNK) {
    const chunk = onDisk.slice(i, i + CHUNK);
    const known = new Map((await media.getMany(chunk)).map((a) => [a.id, a]));
    unrecorded += chunk.filter((id) => !known.has(id)).length;
    // Bytes a removal left behind (the delete failed after the record was marked) go now.
    for (const id of chunk)
      if (known.get(id)?.removed) {
        await store.remove(id);
        leftovers++;
      }
  }

  const report: SweepReport = {
    ran: true,
    reason: `${removed} unreferenced image(s) deleted, ${leftovers} left-over file(s) of removed images deleted, ${unrecorded} file(s) without a record`,
    removed,
    bytes,
    unrecorded,
    leftovers,
  };
  await recordAutonomyEvent({
    action: "media_sweep_run",
    actor: "media:sweep",
    actorKind: "system",
    targetCollection: "media",
    targetId: "images",
    verdict: removed ? "removed" : "kept",
    after: { removed, bytes, unrecorded, leftovers },
    reason: report.reason,
    reversible: false,
  });
  return report;
}
