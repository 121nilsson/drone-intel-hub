import { copyWork, orderedPair, pairKey } from "@/entities/media/copy-work";
import {
  CROP_MATCH_VERSION,
  cropMatch,
  isSamePhotograph,
  prepareImage,
  type PreparedImage,
} from "@/entities/media/crop-match";
import { canonicalId } from "@/entities/drone/identity-group";
import type { ComparedPair } from "@/shared/contracts/media-store";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { greyImage } from "./image-kit.server";
import { mediaStore } from "./select.server";

/**
 * media:copies: finds the stored pictures that are one photograph in different crops, among those
 * that meet on one system's page (entities/media/copy-work.ts), and records each comparison so a
 * pair is compared once. A page reads the matches when it asks for its pictures (`lookupAssets`).
 *
 * Why it may run unattended: a match only groups two tiles on a page. No post, claim or stored file
 * changes, the other version stays reachable, the run is one ledger event and its undo keeps those
 * pairs apart for good. The rule that counts two outlets with one photo as one voice does not read
 * these matches.
 */

/** One comparison takes a few milliseconds, so a run is bounded by time and works off a backlog hourly. */
const BUDGET_MS = 45_000;
/** Pictures whose earlier comparisons are read from the database at once. */
const CHUNK = 100;
/** Prepared pictures kept in memory, about 40 kB each. */
const MAX_PREPARED = 1_000;

const ACTOR = "media:copies";

export interface ImageCopiesReport {
  ran: boolean;
  reason: string;
  compared: number;
  found: number;
  /** The run stopped on its time budget with pairs left. */
  more: boolean;
}

const skipped = (reason: string): ImageCopiesReport => ({
  ran: false,
  reason,
  compared: 0,
  found: 0,
  more: false,
});

/** Lets the server answer requests between two comparisons: they are synchronous work. */
const breathe = () => new Promise<void>((done) => setImmediate(done));

export async function runImageCopies(
  opts: { now?: number; budgetMs?: number } = {},
): Promise<ImageCopiesReport> {
  if (!autonomySwitchEnabled("image_copies")) return skipped("image comparison is off");
  const store = mediaStore();
  if (!store.available) return skipped(store.unavailable ?? "no media store");
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const media = services.media;
  const run = `copies:${new Date(opts.now ?? Date.now()).toISOString()}`;
  const budget = opts.budgetMs ?? BUDGET_MS;

  // A page shows the pictures of every post under its system, however old, so all of them meet.
  const drones = new LocalDroneRepository();
  const [posts] = await Promise.all([
    media.postsWithPictures(),
    services.backend.documents().then((documents) => drones.attach(documents)),
  ]);
  const byId = new Map(drones.list().map((d) => [d.id, d]));
  const work = copyWork(posts, (id) => canonicalId(id, byId));

  const prepared = new Map<string, PreparedImage | null>();
  /** Null for a picture that is gone or cannot be decoded: its pairs are left for another run. */
  const prepare = async (id: string): Promise<PreparedImage | null> => {
    const known = prepared.get(id);
    if (known !== undefined) return known;
    const bytes = (await store.get(id, "thumb")) ?? (await store.get(id, "original"));
    const grey = bytes ? await greyImage(bytes) : null;
    const image = grey ? prepareImage(grey) : null;
    if (prepared.size >= MAX_PREPARED) prepared.delete(prepared.keys().next().value!);
    prepared.set(id, image);
    return image;
  };

  const started = performance.now();
  const found: ComparedPair[] = [];
  let compared = 0;
  let more = false;
  for (let i = 0; i < work.length && !more; i += CHUNK) {
    const chunk = work.slice(i, i + CHUNK);
    const known = new Set(
      (
        await media.comparedPairs(
          chunk.map((w) => w.asset),
          CROP_MATCH_VERSION,
        )
      ).map((p) => pairKey(p.a, p.b)),
    );
    const done: ComparedPair[] = [];
    for (const { asset, others } of chunk) {
      for (const other of others) {
        if (known.has(pairKey(asset, other))) continue;
        if (performance.now() - started > budget) {
          more = true;
          break;
        }
        const mine = await prepare(asset);
        if (!mine) break;
        const theirs = await prepare(other);
        if (!theirs) continue;
        const [a, b] = orderedPair(asset, other);
        const m = cropMatch(mine, theirs);
        done.push({ a, b, same: isSamePhotograph(m), ...m });
        await breathe();
      }
      if (more) break;
    }
    // The matches wait for their ledger row; a run that stops before it compares them again.
    await media.savePairs(
      done.filter((p) => !p.same),
      CROP_MATCH_VERSION,
      run,
    );
    compared += done.length;
    found.push(...done.filter((p) => p.same));
  }

  const reason = `${compared} pair(s) of pictures compared, ${found.length} found to be one photograph${more ? "; time is up, the rest wait for the next run" : ""}`;
  if (found.length) {
    // The row first: a match in force without one could not be seen or undone.
    const event = await recordAutonomyEvent({
      action: "image_copies_found",
      actor: `${ACTOR} · ${CROP_MATCH_VERSION}`,
      actorKind: "heuristic",
      targetCollection: "media",
      targetId: run,
      category: "image_copies",
      before: { sameTile: false },
      after: { sameTile: true, pairs: found.map((p) => [p.a, p.b]) },
      reason: `${reason}. Each pair is one tile on a system's page; no post or file changed.`,
      reversible: true,
    });
    if (!event) throw new Error(`the ledger did not take the row for ${reason}; nothing matched`);
    await media.savePairs(found, CROP_MATCH_VERSION, run);
  }
  return { ran: true, reason, compared, found: found.length, more };
}

/** The owner takes back what one run found: the pictures are apart again and stay apart. */
export async function takeBackCopies(run: string): Promise<{ withdrawn: boolean; reason: string }> {
  const n = await serverServices().media.rejectPairs(run, new Date().toISOString());
  if (!n) return { withdrawn: false, reason: "none of its matches is in force" };
  await recordAutonomyEvent({
    action: "image_copies_withdrawn",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "media",
    targetId: run,
    category: "image_copies",
    before: { sameTile: true },
    after: { sameTile: false, pairs: n },
    reason: `${n} pair(s) of pictures taken apart; they are not matched again`,
  });
  return { withdrawn: true, reason: "" };
}
