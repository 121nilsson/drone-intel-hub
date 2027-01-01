import {
  BASE_EYES,
  BOTH_EYES,
  EXTRA_VECTOR_MODEL,
  eyesOf,
  type Eyes,
} from "@/entities/media/junk-filter";
import type { FilterVersion, FilterVersionStore } from "@/shared/contracts/people-filter-repo";
import { serverServices } from "@/shared/infra/server-services.server";
import { imageFeatures, imageFeaturesUrl } from "./image-features.server";
import { encodePng } from "./image-kit.server";
import { mediaStore } from "./select.server";

/** What the junk filter and the kind check share: the image models they look through. */

const ASK_AT_ONCE = 50;
/** A plain square, tried on the service after a failure: does it still answer? */
const PLAIN = () => encodePng(new Uint8Array(64 * 64 * 4).fill(128), 64, 64);

/** The image models there are numbers of from now on. */
export const currentEyes = (): Eyes => (imageFeaturesUrl() ? BOTH_EYES : BASE_EYES);

/** The service's numbers for a picture, or null when it is this picture it cannot do. */
async function numbersOf(bytes: Uint8Array): Promise<Float32Array | null> {
  try {
    return await imageFeatures(bytes);
  } catch (e) {
    // One picture the service fails on must not stand in the way of every one behind it.
    const works = await imageFeatures(PLAIN()).catch(() => null);
    if (works) return null;
    throw e;
  }
}

/** Asks the image service about pictures it has not seen, one at a time, until the time is up. */
export async function giveExtraNumbers(
  budgetMs: number,
): Promise<{ seen: number; failure: string | null }> {
  const store = mediaStore();
  if (!imageFeaturesUrl() || !store.available) return { seen: 0, failure: null };
  const repo = serverServices().peopleFilter;
  const start = performance.now();
  const inTime = () => performance.now() - start < budgetMs;
  const tried = new Set<string>();
  let seen = 0;
  try {
    while (inTime()) {
      const next = (await repo.withoutVector(EXTRA_VECTOR_MODEL, ASK_AT_ONCE)).filter(
        (p) => !tried.has(p.id),
      );
      if (!next.length) break;
      for (const { id } of next) {
        if (!inTime()) break;
        tried.add(id);
        const bytes = (await store.get(id, "original")) ?? (await store.get(id, "thumb"));
        const vector = bytes ? await numbersOf(bytes) : null;
        if (vector) {
          await repo.saveVector(id, EXTRA_VECTOR_MODEL, vector);
          seen++;
        } else await repo.noteVectorFailure(id, EXTRA_VECTOR_MODEL);
      }
    }
    return { seen, failure: null };
  } catch (e) {
    return { seen, failure: e instanceof Error ? e.message : String(e) };
  }
}

/** The version that acts when this one is taken out of use, if the one it replaced still can. */
export async function goesBackTo(
  repo: Pick<FilterVersionStore, "version">,
  v: FilterVersion,
): Promise<number | null> {
  if (v.replaces === null) return null;
  const before = await repo.version(v.replaces);
  const eyes = currentEyes();
  return before?.state === "replaced" && eyesOf(before.model)?.every((e) => eyes.includes(e))
    ? before.version
    : null;
}
