import { EXTRA_VECTOR_LENGTH, EXTRA_VECTOR_MODEL } from "@/entities/media/junk-filter";

/**
 * The second image model of the junk filter: DINOv2 behind a small HTTP service on a machine of the
 * owner's own (tinygrad-npu or tinygrad-n150, which answer alike). Optional: without IMAGE_FEATURES_URL
 * the filter looks through the first model alone. The address comes from the environment and never
 * from data, and a stored picture's bytes are all that is sent.
 */

const TIMEOUT_MS = 20_000;
const HEALTH_TIMEOUT_MS = 3_000;

export interface ImageAnswer {
  vector: Float32Array;
  /** How long the service says the model took, or null when it did not say. */
  modelMs: number | null;
}

/** The service's address, or undefined when none is set or it is no http address. */
export function imageFeaturesUrl(): string | undefined {
  const raw = process.env["IMAGE_FEATURES_URL"]?.trim();
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const pathOn = (base: string, path: string) =>
  new URL(path, base.endsWith("/") ? base : `${base}/`);

/**
 * The model's numbers for a picture, or null when the service cannot read this one. Anything else
 * that goes wrong throws: then the service is the problem and no picture is blamed for it.
 */
export async function imageFeatures(bytes: Uint8Array): Promise<ImageAnswer | null> {
  const base = imageFeaturesUrl();
  if (!base) throw new Error("IMAGE_FEATURES_URL is not set");
  const res = await fetch(pathOn(base, "embed"), {
    method: "POST",
    body: new Uint8Array(bytes),
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 400 || res.status === 413) return null;
  if (!res.ok) throw new Error(`the image service answered ${res.status}`);
  const { model, features, inference_ms } = (await res.json()) as {
    model?: unknown;
    features?: unknown;
    inference_ms?: unknown;
  };
  if (model !== EXTRA_VECTOR_MODEL)
    throw new Error(`the image service runs ${String(model)}, not ${EXTRA_VECTOR_MODEL}`);
  if (
    !Array.isArray(features) ||
    features.length !== EXTRA_VECTOR_LENGTH ||
    !features.every((x) => typeof x === "number" && Number.isFinite(x))
  )
    throw new Error("the image service did not answer with the model's numbers");
  return {
    vector: Float32Array.from(features as number[]),
    modelMs:
      typeof inference_ms === "number" && Number.isFinite(inference_ms) && inference_ms >= 0
        ? inference_ms
        : null,
  };
}

/** What the service says it runs on ("NPU, whole blocks"), or null. Shown, never acted on. */
export async function imageServiceDevice(): Promise<string | null> {
  const base = imageFeaturesUrl();
  if (!base) return null;
  try {
    const res = await fetch(pathOn(base, "health"), {
      redirect: "error",
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    const { device } = (await res.json()) as { device?: unknown };
    return typeof device === "string" && device.trim() ? device.trim().slice(0, 80) : null;
  } catch {
    return null;
  }
}
