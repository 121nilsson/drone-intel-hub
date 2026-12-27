import { decode as decodeJpeg, encode as encodeJpeg } from "jpeg-js";
import { PNG } from "pngjs";
import sharp from "sharp";
import { readImageHeader, type ImageHeader } from "@/entities/media/image-format";
import { perceptualHash } from "@/entities/media/phash";
import type { Grey } from "@/entities/media/crop-match";
import { MAX_MEDIA_PIXELS, MIN_MEDIA_SIDE, type ImageMime } from "@/entities/media/types";

/**
 * Image handling for bytes someone else wrote. The declared size is read from the header and
 * refused before a decoder runs; a decoder that throws costs the file its hash and thumbnail,
 * never the caller its result. JPEG and PNG are decoded in pure JavaScript. WebP and GIF have no
 * such decoder, and a quarter of the stored files are WebP (outlets serve it behind ".jpg" links),
 * so they go to libvips through sharp, capped at the same pixel count, first frame only. Without a
 * hash a WebP photo was its own tile on every outlet that carried it.
 */

export interface ImageAnalysis {
  header: ImageHeader;
  phash?: string;
  thumb?: Uint8Array;
}
export type ImageRefusal = "not_image" | "too_small" | "too_many_pixels";

const THUMB_SIDE = 480;
const THUMB_QUALITY = 78;
const MODEL_SIDE = 1568;
const MODEL_QUALITY = 85;
/**
 * Largest image that is decoded. Decoding is 4 bytes a pixel in memory, in one synchronous call;
 * a larger image is still stored and served, without a hash or a thumbnail.
 */
export const MAX_DECODE_PIXELS = 16_000_000;
/** A format that cannot be decoded goes to a model as it is only when it is this small. */
const MODEL_RAW_LIMIT = 1_500_000;

interface Pixels {
  data: Uint8Array;
  width: number;
  height: number;
}

/**
 * WebP or GIF (first frame) to opaque RGBA through libvips, transparency on white as for PNG, or
 * null. `limitInputPixels` makes libvips refuse a frame larger than a header that lied about it.
 */
async function decodeNative(bytes: Uint8Array): Promise<Pixels | null> {
  try {
    const { data, info } = await sharp(bytes, {
      limitInputPixels: MAX_DECODE_PIXELS,
      pages: 1,
      failOn: "error",
    })
      .flatten({ background: "#ffffff" })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 4 || info.width * info.height > MAX_DECODE_PIXELS) return null;
    return {
      data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      width: info.width,
      height: info.height,
    };
  } catch {
    return null;
  }
}

/** Decodes to opaque RGBA, or null (corrupt body, decoder limit hit). */
async function decodePixels(bytes: Uint8Array, header: ImageHeader): Promise<Pixels | null> {
  const mime: ImageMime = header.mime;
  if (header.width * header.height > MAX_DECODE_PIXELS) return null;
  if (mime === "image/webp" || mime === "image/gif") return decodeNative(bytes);
  try {
    if (mime === "image/jpeg") {
      const img = decodeJpeg(bytes, {
        useTArray: true,
        formatAsRGBA: true,
        maxResolutionInMP: MAX_DECODE_PIXELS / 1_000_000,
        maxMemoryUsageInMB: 256,
      });
      // The decoder is the authority on size once it has run: a header can lie about its frame.
      if (img.width * img.height > MAX_DECODE_PIXELS) return null;
      return { data: img.data, width: img.width, height: img.height };
    }
    if (mime === "image/png") {
      const img = PNG.sync.read(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      const data = new Uint8Array(img.data);
      // Transparent areas would otherwise hash and shrink as black.
      for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3]!;
        if (a === 255) continue;
        for (let c = 0; c < 3; c++)
          data[i + c] = Math.round((data[i + c]! * a + 255 * (255 - a)) / 255);
        data[i + 3] = 255;
      }
      return { data, width: img.width, height: img.height };
    }
  } catch {
    return null;
  }
  return null;
}

/** Area-average downscale, so a thin line or a screenshot's text does not alias away. */
export function resizeRgba(
  rgba: Uint8Array,
  width: number,
  height: number,
  newWidth: number,
  newHeight: number,
): Uint8Array {
  const out = new Uint8Array(newWidth * newHeight * 4);
  const xs = width / newWidth;
  const ys = height / newHeight;
  for (let y = 0; y < newHeight; y++) {
    const y0 = Math.floor(y * ys);
    const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil((y + 1) * ys)));
    for (let x = 0; x < newWidth; x++) {
      const x0 = Math.floor(x * xs);
      const x1 = Math.max(x0 + 1, Math.min(width, Math.ceil((x + 1) * xs)));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * width + xx) * 4;
          r += rgbaAt(rgba, i);
          g += rgbaAt(rgba, i + 1);
          b += rgbaAt(rgba, i + 2);
          a += rgbaAt(rgba, i + 3);
        }
      const n = (y1 - y0) * (x1 - x0);
      const o = (y * newWidth + x) * 4;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
      out[o + 3] = Math.round(a / n);
    }
  }
  return out;
}

const rgbaAt = (a: Uint8Array, i: number) => a[i]!;

/** A JPEG whose long edge is at most `maxSide`, from decoded pixels; null when already smaller. */
function shrunkJpeg(
  p: Pixels,
  maxSide: number,
  quality: number,
  always = false,
): Uint8Array | null {
  const long = Math.max(p.width, p.height);
  if (long <= maxSide && !always) return null;
  const scale = Math.min(1, maxSide / long);
  const w = Math.max(1, Math.round(p.width * scale));
  const h = Math.max(1, Math.round(p.height * scale));
  const data = scale === 1 ? p.data : resizeRgba(p.data, p.width, p.height, w, h);
  return new Uint8Array(encodeJpeg({ data, width: w, height: h }, quality).data);
}

/** Format and size from the bytes; decode for the hash and a JPEG thumbnail. */
export async function analyseImage(
  bytes: Uint8Array,
): Promise<ImageAnalysis | { error: ImageRefusal }> {
  const header = readImageHeader(bytes);
  if (!header) return { error: "not_image" };
  if (header.width * header.height > MAX_MEDIA_PIXELS) return { error: "too_many_pixels" };
  if (header.width < MIN_MEDIA_SIDE || header.height < MIN_MEDIA_SIDE)
    return { error: "too_small" };
  const pixels = await decodePixels(bytes, header);
  if (!pixels) return { header };
  const out: ImageAnalysis = { header };
  const phash = perceptualHash(pixels.data, pixels.width, pixels.height);
  if (phash) out.phash = phash;
  try {
    const thumb = shrunkJpeg(pixels, THUMB_SIDE, THUMB_QUALITY);
    if (thumb) out.thumb = thumb;
  } catch {
    // No thumbnail: the original is served.
  }
  return out;
}

/** Long side of the grey copy two pictures are compared on (entities/media/crop-match.ts). */
const GREY_SIDE = 128;

/** A small grey copy of a stored picture or its thumbnail, or null when it cannot be decoded. */
export async function greyImage(bytes: Uint8Array): Promise<Grey | null> {
  const header = readImageHeader(bytes);
  if (!header) return null;
  const p = await decodePixels(bytes, header);
  if (!p) return null;
  const scale = Math.min(1, GREY_SIDE / Math.max(p.width, p.height));
  const w = Math.max(1, Math.round(p.width * scale));
  const h = Math.max(1, Math.round(p.height * scale));
  const rgba = resizeRgba(p.data, p.width, p.height, w, h);
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++)
    d[i] = rgba[i * 4]! * 0.299 + rgba[i * 4 + 1]! * 0.587 + rgba[i * 4 + 2]! * 0.114;
  return { w, h, d };
}

/**
 * A picture or its thumbnail drawn `side` pixels square, stretched if it is not square, as its red,
 * green and blue planes. sharp is given pixels, not the file.
 */
export async function colourPlanes(bytes: Uint8Array, side: number): Promise<Grey[] | null> {
  const header = readImageHeader(bytes);
  if (!header) return null;
  const p = await decodePixels(bytes, header);
  if (!p) return null;
  const out = await sharp(p.data, { raw: { width: p.width, height: p.height, channels: 4 } })
    .removeAlpha()
    .resize(side, side, { fit: "fill", kernel: "cubic" })
    .raw()
    .toBuffer();
  return [0, 1, 2].map((c) => {
    const d = new Float32Array(side * side);
    for (let i = 0; i < d.length; i++) d[i] = out[i * 3 + c]!;
    return { w: side, h: side, d };
  });
}

/**
 * The middle square of a stored picture or its thumbnail as RGB bytes, `side` pixels wide, or null
 * when it cannot be decoded. sharp only shrinks here: it is given pixels, not the file.
 */
export async function squareRgb(bytes: Uint8Array, side: number): Promise<Uint8Array | null> {
  const header = readImageHeader(bytes);
  if (!header) return null;
  const p = await decodePixels(bytes, header);
  if (!p) return null;
  const out = await sharp(p.data, { raw: { width: p.width, height: p.height, channels: 4 } })
    .removeAlpha()
    .resize(side, side, { fit: "cover", kernel: "cubic" })
    .raw()
    .toBuffer();
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

/** A JPEG no larger than `maxSide` on its long edge, for a vision model; else the original or null. */
export async function imageForModel(
  bytes: Uint8Array,
  maxSide: number = MODEL_SIDE,
): Promise<{ mime: ImageMime; bytes: Uint8Array } | null> {
  const header = readImageHeader(bytes);
  if (!header || header.width * header.height > MAX_MEDIA_PIXELS) return null;
  const pixels = await decodePixels(bytes, header);
  if (pixels) {
    try {
      const small = shrunkJpeg(pixels, maxSide, MODEL_QUALITY);
      if (small) return { mime: "image/jpeg", bytes: small };
      // Small enough already: PNG with alpha is flattened, a JPEG goes as it came.
      if (header.mime === "image/jpeg") return { mime: header.mime, bytes };
      const flat = shrunkJpeg(pixels, maxSide, MODEL_QUALITY, true);
      if (flat) return { mime: "image/jpeg", bytes: flat };
    } catch {
      // Fall through to the raw bytes rule.
    }
  }
  return bytes.length <= MODEL_RAW_LIMIT ? { mime: header.mime, bytes } : null;
}

/** RGBA to PNG bytes (used to render control images). */
export function encodePng(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const png = new PNG({ width, height });
  png.data = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  return new Uint8Array(PNG.sync.write(png));
}
