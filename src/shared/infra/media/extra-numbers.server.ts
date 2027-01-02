import {
  BASE_EYES,
  BOTH_EYES,
  EXTRA_VECTOR_MODEL,
  eyesOf,
  type Eyes,
} from "@/entities/media/junk-filter";
import { ordered, quantile } from "@/entities/analytics/charts";
import type { FilterVersion, FilterVersionStore } from "@/shared/contracts/people-filter-repo";
import { serverServices } from "@/shared/infra/server-services.server";
import {
  imageFeatures,
  imageFeaturesUrl,
  imageServiceDevice,
  type ImageAnswer,
} from "./image-features.server";
import { encodePng } from "./image-kit.server";
import { mediaStore } from "./select.server";

/** What the junk filter and the kind check share: the image models they look through. */

const ASK_AT_ONCE = 50;
/** A plain square, tried on the service after a failure: does it still answer? */
const PLAIN = () => encodePng(new Uint8Array(64 * 64 * 4).fill(128), 64, 64);

/** The image models there are numbers of from now on. */
export const currentEyes = (): Eyes => (imageFeaturesUrl() ? BOTH_EYES : BASE_EYES);

/** The service's numbers for a picture, or null when it is this picture it cannot do. */
async function numbersOf(bytes: Uint8Array): Promise<ImageAnswer | null> {
  try {
    return await imageFeatures(bytes);
  } catch (e) {
    // One picture the service fails on must not stand in the way of every one behind it.
    const works = await imageFeatures(PLAIN()).catch(() => null);
    if (works) return null;
    throw e;
  }
}

/** What one run's pictures took, for the charts. A run that asked nothing leaves no row. */
async function noteRun(
  by: { task: string; at: string },
  took: { model: number[]; answer: number[]; failed: number; wallMs: number },
  failure: string | null,
): Promise<void> {
  if (!took.answer.length && !took.failed && !failure) return;
  const device = failure ? null : await imageServiceDevice();
  try {
    await serverServices().pictureHistory.saveServiceRun({
      run: `${by.task}:${by.at}`,
      at: by.at,
      task: by.task,
      device,
      pictures: took.answer.length,
      failed: took.failed,
      modelMedianMs: middle(took.model, 0.5),
      modelP95Ms: middle(took.model, 0.95),
      answerMedianMs: middle(took.answer, 0.5),
      answerP95Ms: middle(took.answer, 0.95),
      wallMs: took.wallMs,
      failure: failure?.slice(0, 200) ?? null,
    });
  } catch (e) {
    // A chart without a point is no reason to leave the pictures unjudged.
    console.error(`[${by.task}] the image service's times were not saved`, e);
  }
}

const middle = (values: number[], q: number) =>
  values.length ? quantile(ordered(values), q) : null;

/** Asks the image service about pictures it has not seen, one at a time, until the time is up. */
export async function giveExtraNumbers(
  budgetMs: number,
  by: { task: string; at: string },
): Promise<{ seen: number; failure: string | null }> {
  const store = mediaStore();
  if (!imageFeaturesUrl() || !store.available) return { seen: 0, failure: null };
  const repo = serverServices().peopleFilter;
  const start = performance.now();
  const inTime = () => performance.now() - start < budgetMs;
  const tried = new Set<string>();
  const took = { model: [] as number[], answer: [] as number[], failed: 0 };
  let failure: string | null = null;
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
        const asked = performance.now();
        const answer = bytes ? await numbersOf(bytes) : null;
        if (answer) {
          const answerMs = performance.now() - asked;
          await repo.saveVector(id, EXTRA_VECTOR_MODEL, answer.vector);
          took.answer.push(answerMs);
          if (answer.modelMs !== null) took.model.push(answer.modelMs);
        } else {
          if (bytes) took.failed++;
          await repo.noteVectorFailure(id, EXTRA_VECTOR_MODEL);
        }
      }
    }
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
  }
  await noteRun(by, { ...took, wallMs: performance.now() - start }, failure);
  return { seen: took.answer.length, failure };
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
