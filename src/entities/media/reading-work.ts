import type { RawDispatch } from "@/entities/dispatch/types";
import { textExpired } from "@/entities/dispatch/relevance-sample";
import { mentions } from "@/entities/drone/name-key";
import type { Drone } from "@/entities/drone/types";
import { MAX_RESEMBLANCE_CANDIDATES, type ResemblanceCandidate } from "./image-reading";
import { setAsideAsJunk } from "./junk-filter";
import { isOffEveryPage } from "./kind-check";
import { isSample, screenedOut } from "./people-filter";
import { isEvidence, type MediaAsset } from "./types";

/**
 * Which stored images a vision model reads next, and which catalogue entries it may be asked to
 * compare an image with. Pure: the loop (shared/infra/media/image-reading.server.ts) supplies the
 * posts, the asset records and the catalogue, and does the reading.
 */

/** A reading is tried this many times; an image no model can read is then left alone. */
export const MAX_READ_ATTEMPTS = 2;

type ReadState = Pick<
  MediaAsset,
  "reading" | "removed" | "readAttempts" | "mark" | "verdicts" | "screen" | "junk" | "kindCheck"
>;

export interface ReadingWork {
  asset: string;
  /** The newest post that carries it: what the candidate list is drawn for. */
  dispatchId: string;
}

/**
 * A post worth an image reading: one the analysis used (its pictures may carry the figures the
 * text lacks), a media-led post still waiting, or a media-led post the gate dropped whose text is
 * still kept. Other posts (failed, duplicate, expired) are not worth a paid reading.
 */
function worthReading(d: RawDispatch, now: number): boolean {
  if (d.status === "processed") return true;
  if (!d.mediaLed) return false;
  return d.status === "pending" || (d.status === "irrelevant" && !textExpired(d, now));
}

/**
 * The images to read, in order: processed posts before the others, the newest post first, each
 * asset once. An asset that has a reading, was removed, has no record or failed
 * `MAX_READ_ATTEMPTS` times is skipped. A picture one of the filters set
 * aside (the kind check: on every page it is on) or an analyst hid is read after all others, except
 * the filters' sample (`isSample`), which keeps its place whatever anybody said of it: what the reader
 * says there is how a filter's mistakes are counted. `pageOf` gives the entry readers see for one a post
 * is filed under, which is how the kind check names it.
 */
export function imagesToRead(
  dispatches: readonly RawDispatch[],
  assets: ReadonlyMap<string, ReadState>,
  now: number,
  pageOf: (entry: string) => string = (entry) => entry,
): ReadingWork[] {
  const posts = dispatches
    .filter((d) => d.media?.length && worthReading(d, now))
    .sort((a, b) => {
      const pa = a.status === "processed" ? 0 : 1;
      const pb = b.status === "processed" ? 0 : 1;
      return pa - pb || b.createdAt.localeCompare(a.createdAt);
    });
  const pages = new Map<string, Set<string>>();
  for (const d of dispatches)
    for (const m of d.media ?? [])
      if (m.asset && d.droneIds?.length)
        pages.set(m.asset, new Set([...(pages.get(m.asset) ?? []), ...d.droneIds.map(pageOf)]));
  const seen = new Set<string>();
  const out: ReadingWork[] = [];
  const last: ReadingWork[] = [];
  for (const d of posts)
    for (const m of d.media ?? []) {
      if (!m.asset || !isEvidence(m) || seen.has(m.asset)) continue;
      seen.add(m.asset);
      const a = assets.get(m.asset);
      if (!a || a.reading || a.removed || (a.readAttempts ?? 0) >= MAX_READ_ATTEMPTS) continue;
      const hidden = !!a.mark && a.mark.value !== "system";
      const waits =
        !isSample(m.asset) &&
        (hidden || screenedOut(a) || setAsideAsJunk(a) || isOffEveryPage(a, pages.get(m.asset)));
      (waits ? last : out).push({ asset: m.asset, dispatchId: d.id });
    }
  return [...out, ...last];
}

const specCount = (d: Drone) => d.specs.reduce((n, s) => n + s.claims.length, 0);

/** One line: what class of system it is, where from, who makes it. Only what the entry holds. */
function noteOf(d: Drone): string {
  const parts: string[] = [];
  if (d.systemClass) parts.push(d.systemClass.replace("_", " "));
  if (d.domain) parts.push(`${d.domain.toLowerCase()} domain`);
  if (d.origin) parts.push(`origin ${d.origin}`);
  if (d.manufacturer) parts.push(d.manufacturer);
  return parts.join(", ");
}

/**
 * The entries a reader may say an image resembles: those the post's own text names first (a post
 * about a Lancet more likely shows one), then the entries with the most figures filed, so the list
 * is a fair spread of what the catalogue knows best. Merged-away entries are left out; read the
 * catalogue through `catalogueOf`, which already folds them into the entry readers see.
 */
export function resemblanceCandidates(
  drones: readonly Drone[],
  postText: string,
  limit = MAX_RESEMBLANCE_CANDIDATES,
): ResemblanceCandidate[] {
  const live = drones.filter((d) => !d.mergedInto);
  const named = (d: Drone) =>
    [d.name, d.cyrillic, ...d.aliases].some((n) => !!n && mentions(postText, n));
  const first = live.filter(named);
  const rest = live
    .filter((d) => !first.includes(d))
    .sort((a, b) => specCount(b) - specCount(a) || a.name.localeCompare(b.name));
  return [...first, ...rest]
    .slice(0, limit)
    .map((d) => ({ id: d.id, name: d.name, note: noteOf(d) }));
}
