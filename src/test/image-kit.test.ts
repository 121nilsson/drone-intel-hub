import { crc32, createDeflate } from "node:zlib";
import { describe, expect, it } from "vitest";
import { encode } from "jpeg-js";
import { PNG } from "pngjs";
import sharp from "sharp";
import { readImageHeader } from "@/entities/media/image-format";
import { samePhoto } from "@/entities/media/phash";
import { analyseImage, encodePng, imageForModel } from "@/shared/infra/media/image-kit.server";

function rgba(width: number, height: number, alpha = 255): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const v = Math.round(128 + 100 * Math.sin(x / 17) * Math.cos(y / 23));
      out[i] = v;
      out[i + 1] = (x * 255) / width;
      out[i + 2] = (y * 255) / height;
      out[i + 3] = alpha;
    }
  return out;
}
const jpegOf = (w: number, h: number) =>
  new Uint8Array(encode({ data: rgba(w, h), width: w, height: h }, 85).data);

/** A PNG signature and IHDR only: enough for a header, and no decoder could finish it. */
function pngHeaderOnly(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, width);
  dv.setUint32(20, height);
  b[24] = 8;
  b[25] = 6;
  return b;
}

describe("analyseImage", () => {
  it("gives a JPEG a header, a hash and a 480 px JPEG thumbnail", async () => {
    const r = await analyseImage(jpegOf(1200, 800));
    if ("error" in r) throw new Error(r.error);
    expect(r.header).toEqual({ mime: "image/jpeg", width: 1200, height: 800 });
    expect(r.phash).toMatch(/^[0-9a-f]{16}$/);
    const t = readImageHeader(r.thumb!);
    expect(t?.mime).toBe("image/jpeg");
    expect(Math.max(t!.width, t!.height)).toBe(480);
  });

  it("gives a PNG a hash and a thumbnail", async () => {
    const r = await analyseImage(encodePng(rgba(900, 600), 900, 600));
    if ("error" in r) throw new Error(r.error);
    expect(r.header.mime).toBe("image/png");
    expect(r.phash).toBeDefined();
    expect(readImageHeader(r.thumb!)?.width).toBe(480);
  });

  it("gives an image of at most 480 px no thumbnail", async () => {
    const r = await analyseImage(jpegOf(400, 300));
    if ("error" in r) throw new Error(r.error);
    expect(r.phash).toBeDefined();
    expect(r.thumb).toBeUndefined();
  });

  it("refuses by the declared size without decoding", async () => {
    expect(await analyseImage(pngHeaderOnly(20000, 20000))).toEqual({ error: "too_many_pixels" });
  });

  it("refuses an icon", async () => {
    expect(await analyseImage(jpegOf(64, 64))).toEqual({ error: "too_small" });
  });

  it("refuses HTML and SVG by their bytes", async () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(await analyseImage(enc("<html><script>alert(1)</script></html>"))).toEqual({
      error: "not_image",
    });
    expect(
      await analyseImage(enc('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"/>')),
    ).toEqual({ error: "not_image" });
  });

  it("keeps the header and drops the hash when the body is corrupt", async () => {
    const good = jpegOf(600, 400);
    const bad = good.slice(0, 700); // header intact, scan data cut short
    for (let i = 400; i < 700; i++) bad[i] = 0xaa;
    const r = await analyseImage(bad);
    if ("error" in r) throw new Error(r.error);
    expect(r.header.width).toBe(600);
    expect(r.phash).toBeUndefined();
    expect(r.thumb).toBeUndefined();
  });

  it("composites PNG transparency onto white", async () => {
    const clear = await analyseImage(encodePng(new Uint8Array(300 * 300 * 4), 300, 300));
    if ("error" in clear) throw new Error(clear.error);
    // All transparent is a flat white picture: every grid cell equal, so no gradient bits.
    expect(clear.phash).toBe("0000000000000000");
    const half = await analyseImage(encodePng(rgba(300, 300, 128), 300, 300));
    expect("error" in half).toBe(false);
  });
});

/**
 * A picture drawn in coordinates relative to its size, so two sizes of it are one photograph with
 * gradients both ways (the striped test picture above hashes flat and never matches anything).
 */
function photo(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [u, v] = [x / width, y / height];
      const i = (y * width + x) * 4;
      data[i] = Math.round(128 + 100 * Math.sin(7 * u) * Math.cos(5 * v));
      data[i + 1] = Math.round(128 + 90 * Math.cos(4 * u + 6 * v));
      data[i + 2] = Math.round(128 + 60 * Math.sin(9 * v));
      data[i + 3] = 255;
    }
  return { data, width, height };
}

/** The test picture re-encoded by another program, as an outlet's image CDN would serve it. */
const raw = (w: number, h: number, alpha = 255) =>
  sharp(Buffer.from(rgba(w, h, alpha)), { raw: { width: w, height: h, channels: 4 } });
/** Opaque pictures are written as a plain lossy frame (a "VP8 " chunk), as most outlets serve. */
const webpOf = async (w: number, h: number, alpha = 255) => {
  const img = alpha === 255 ? raw(w, h).removeAlpha() : raw(w, h, alpha);
  return new Uint8Array(await img.webp({ quality: 80 }).toBuffer());
};
const gifOf = async (w: number, h: number) => new Uint8Array(await raw(w, h).gif().toBuffer());

/** A PNG chunk: length, type, data, checksum. */
function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** An interlaced 300 x 300 PNG whose data inflates to `mb` megabytes of zeros. */
async function interlacedBomb(mb: number): Promise<Uint8Array> {
  const deflate = createDeflate({ level: 9 });
  const parts: Buffer[] = [];
  deflate.on("data", (part: Buffer) => parts.push(part));
  const done = new Promise((resolve) => deflate.on("end", resolve));
  const zeros = Buffer.alloc(1_000_000);
  for (let i = 0; i < mb; i++)
    if (!deflate.write(zeros)) await new Promise((resolve) => deflate.once("drain", resolve));
  deflate.end();
  await done;
  const head = Buffer.alloc(13);
  head.writeUInt32BE(300, 0);
  head.writeUInt32BE(300, 4);
  head.set([8, 6, 0, 0, 1], 8);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", head),
      chunk("IDAT", Buffer.concat(parts)),
      chunk("IEND", new Uint8Array()),
    ]),
  );
}

describe("analyseImage on interlaced PNG", () => {
  it("gives one the hash of the same picture stored plainly", async () => {
    const raw = { width: 900, height: 600, channels: 4 as const };
    const plain = await analyseImage(encodePng(rgba(900, 600), 900, 600));
    const interlaced = await analyseImage(
      new Uint8Array(await sharp(rgba(900, 600), { raw }).png({ progressive: true }).toBuffer()),
    );
    if ("error" in plain || "error" in interlaced) throw new Error("not read");
    expect(interlaced.phash).toBe(plain.phash);
  });

  it("does not inflate more than the header declares", async () => {
    const bomb = await interlacedBomb(300);
    expect(bomb.length).toBeLessThan(400_000);
    // The peak of this process, in kilobytes: what an inflated file took stays in it after it is freed.
    const before = process.resourceUsage().maxRSS;
    await analyseImage(bomb);
    expect((process.resourceUsage().maxRSS - before) / 1000).toBeLessThan(100);
  });
});

describe("analyseImage on WebP and GIF", () => {
  it("gives a WebP a hash and a JPEG thumbnail", async () => {
    const r = await analyseImage(await webpOf(1200, 800));
    if ("error" in r) throw new Error(r.error);
    expect(r.header).toEqual({ mime: "image/webp", width: 1200, height: 800 });
    expect(r.phash).toMatch(/^[0-9a-f]{16}$/);
    expect(readImageHeader(r.thumb!)).toMatchObject({ mime: "image/jpeg", width: 480 });
  });

  it("calls a WebP copy at another size the same photo as the JPEG", async () => {
    const big = photo(1400, 933);
    const jpeg = await analyseImage(new Uint8Array(encode({ ...big, data: big.data }, 85).data));
    const small = photo(1000, 667);
    const raw3 = { raw: { width: small.width, height: small.height, channels: 4 as const } };
    const webpBytes = await sharp(Buffer.from(small.data), raw3).removeAlpha().webp().toBuffer();
    const webp = await analyseImage(new Uint8Array(webpBytes));
    if ("error" in jpeg || "error" in webp) throw new Error("refused");
    expect(samePhoto(jpeg.phash, webp.phash)).toBe(true);
  });

  it("composites WebP transparency onto white, as for PNG", async () => {
    const r = await analyseImage(await webpOf(300, 300, 0));
    if ("error" in r) throw new Error(r.error);
    expect(r.phash).toBe("0000000000000000");
  });

  it("hashes the first frame of a GIF", async () => {
    const r = await analyseImage(await gifOf(600, 400));
    if ("error" in r) throw new Error(r.error);
    expect(r.header.mime).toBe("image/gif");
    expect(r.phash).toMatch(/^[0-9a-f]{16}$/);
  });

  it("keeps the header and drops the hash when a WebP body is corrupt", async () => {
    const good = await webpOf(600, 400);
    const bad = good.slice(0, 200);
    for (let i = 40; i < bad.length; i++) bad[i] = 0xaa;
    const r = await analyseImage(bad);
    if ("error" in r) throw new Error(r.error);
    expect(r.header).toEqual({ mime: "image/webp", width: 600, height: 400 });
    expect(r.phash).toBeUndefined();
    expect(r.thumb).toBeUndefined();
  });

  it("refuses a WebP by its declared size before libvips sees it", async () => {
    const b = await webpOf(600, 400);
    // A lossy frame header claiming 16383 x 16383 (14-bit maximum), body unchanged.
    const lie = b.slice();
    lie[26] = 0xff;
    lie[27] = 0x3f;
    lie[28] = 0xff;
    lie[29] = 0x3f;
    expect(await analyseImage(lie)).toEqual({ error: "too_many_pixels" });
  });
});

describe("imageForModel", () => {
  it("sends a WebP as a JPEG no larger than 1568 px", async () => {
    const r = await imageForModel(await webpOf(2400, 1600));
    expect(r?.mime).toBe("image/jpeg");
    expect(readImageHeader(r!.bytes)?.width).toBe(1568);
  });

  it("shrinks a wide image to 1568 px as a JPEG", async () => {
    const r = await imageForModel(encodePng(rgba(3000, 200), 3000, 200));
    expect(r?.mime).toBe("image/jpeg");
    expect(readImageHeader(r!.bytes)?.width).toBe(1568);
  });

  it("sends a small JPEG as it is and a small PNG as a JPEG", async () => {
    const j = jpegOf(500, 400);
    expect((await imageForModel(j))?.bytes).toBe(j);
    expect((await imageForModel(encodePng(rgba(300, 300), 300, 300)))?.mime).toBe("image/jpeg");
  });

  it("passes a small undecodable format through and refuses junk", async () => {
    const png = PNG.sync.write(new PNG({ width: 2, height: 2 }));
    expect(await imageForModel(new Uint8Array(png))).toBeDefined();
    expect(await imageForModel(new TextEncoder().encode("<html>"))).toBeNull();
  });
});
