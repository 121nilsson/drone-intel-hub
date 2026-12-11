import type { ImageMime } from "./types";

/**
 * What a file is, read from its own bytes. The server's Content-Type and the URL's extension are
 * someone else's claim and are never consulted: an HTML page or an SVG served as "image/jpeg" is
 * refused here, before anything is stored or decoded. Dimensions come from the header, so a
 * decompression bomb is refused by its declared size without decoding a pixel.
 */
export interface ImageHeader {
  mime: ImageMime;
  width: number;
  height: number;
}

const ascii = (b: Uint8Array, at: number, n: number) =>
  String.fromCharCode(...b.subarray(at, at + n));
const be16 = (b: Uint8Array, at: number) => (b[at]! << 8) | b[at + 1]!;
const le16 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const be32 = (b: Uint8Array, at: number) =>
  ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const le24 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);

function jpeg(b: Uint8Array): ImageHeader | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let at = 2;
  while (at + 9 < b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1]!;
    // Fill bytes and stand-alone markers carry no length.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      at += 2;
      continue;
    }
    const length = be16(b, at + 2);
    if (length < 2) return null;
    // SOF0..SOF15 hold the frame size; C4, C8 and CC are tables, not frames.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return { mime: "image/jpeg", height: be16(b, at + 5), width: be16(b, at + 7) };
    // Start of scan before any frame header: not a file a decoder should be handed.
    if (marker === 0xda) return null;
    at += 2 + length;
  }
  return null;
}

function png(b: Uint8Array): ImageHeader | null {
  if (b.length < 24 || be32(b, 0) !== 0x89504e47 || be32(b, 4) !== 0x0d0a1a0a) return null;
  if (ascii(b, 12, 4) !== "IHDR") return null;
  return { mime: "image/png", width: be32(b, 16), height: be32(b, 20) };
}

function gif(b: Uint8Array): ImageHeader | null {
  if (b.length < 10) return null;
  const sig = ascii(b, 0, 6);
  if (sig !== "GIF87a" && sig !== "GIF89a") return null;
  return { mime: "image/gif", width: le16(b, 6), height: le16(b, 8) };
}

function webp(b: Uint8Array): ImageHeader | null {
  if (b.length < 30 || ascii(b, 0, 4) !== "RIFF" || ascii(b, 8, 4) !== "WEBP") return null;
  const chunk = ascii(b, 12, 4);
  if (chunk === "VP8X")
    return { mime: "image/webp", width: le24(b, 24) + 1, height: le24(b, 27) + 1 };
  if (chunk === "VP8 ") {
    // Lossy: a 3-byte frame tag, the start code 9D 01 2A, then two 14-bit sizes.
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { mime: "image/webp", width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    if (b[20] !== 0x2f) return null;
    const bits = (b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24)) >>> 0;
    return { mime: "image/webp", width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return null;
}

/** The format and declared size of `bytes`, or null when it is not a format this app stores. */
export function readImageHeader(bytes: Uint8Array): ImageHeader | null {
  const h = jpeg(bytes) ?? png(bytes) ?? gif(bytes) ?? webp(bytes);
  if (!h || h.width <= 0 || h.height <= 0) return null;
  return h;
}

export const EXTENSION: Record<ImageMime, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};
