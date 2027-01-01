import { EXTRA_VECTOR_LENGTH, EXTRA_VECTOR_MODEL } from "@/entities/media/junk-filter";

/**
 * The second image model of the junk filter: DINOv2 behind a small HTTP service on a machine of the
 * owner's own (tinygrad-npu or tinygrad-n150, which answer alike). Optional: without IMAGE_FEATURES_URL
 * the filter looks through the first model alone. The address comes from the environment and never
 * from data, and a stored picture's bytes are all that is sent.
 */

const TIMEOUT_MS = 20_000;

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

/**
 * The model's numbers for a picture, or null when the service cannot read this one. Anything else
 * that goes wrong throws: then the service is the problem and no picture is blamed for it.
 */
export async function imageFeatures(bytes: Uint8Array): Promise<Float32Array | null> {
  const base = imageFeaturesUrl();
  if (!base) throw new Error("IMAGE_FEATURES_URL is not set");
  const res = await fetch(new URL("embed", base.endsWith("/") ? base : `${base}/`), {
    method: "POST",
    body: new Uint8Array(bytes),
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 400 || res.status === 413) return null;
  if (!res.ok) throw new Error(`the image service answered ${res.status}`);
  const { model, features } = (await res.json()) as { model?: unknown; features?: unknown };
  if (model !== EXTRA_VECTOR_MODEL)
    throw new Error(`the image service runs ${String(model)}, not ${EXTRA_VECTOR_MODEL}`);
  if (
    !Array.isArray(features) ||
    features.length !== EXTRA_VECTOR_LENGTH ||
    !features.every((x) => typeof x === "number" && Number.isFinite(x))
  )
    throw new Error("the image service did not answer with the model's numbers");
  return Float32Array.from(features as number[]);
}
