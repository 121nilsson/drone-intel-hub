import { describe, expect, it } from "vitest";
import { encode } from "jpeg-js";
import { PNG } from "pngjs";
import { readImageHeader } from "@/entities/media/image-format";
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
  it("gives a JPEG a header, a hash and a 480 px JPEG thumbnail", () => {
    const r = analyseImage(jpegOf(1200, 800));
    if ("error" in r) throw new Error(r.error);
    expect(r.header).toEqual({ mime: "image/jpeg", width: 1200, height: 800 });
    expect(r.phash).toMatch(/^[0-9a-f]{16}$/);
    const t = readImageHeader(r.thumb!);
    expect(t?.mime).toBe("image/jpeg");
    expect(Math.max(t!.width, t!.height)).toBe(480);
  });

  it("gives a PNG a hash and a thumbnail", () => {
    const r = analyseImage(encodePng(rgba(900, 600), 900, 600));
    if ("error" in r) throw new Error(r.error);
    expect(r.header.mime).toBe("image/png");
    expect(r.phash).toBeDefined();
    expect(readImageHeader(r.thumb!)?.width).toBe(480);
  });

  it("gives an image of at most 480 px no thumbnail", () => {
    const r = analyseImage(jpegOf(400, 300));
    if ("error" in r) throw new Error(r.error);
    expect(r.phash).toBeDefined();
    expect(r.thumb).toBeUndefined();
  });

  it("refuses by the declared size without decoding", () => {
    expect(analyseImage(pngHeaderOnly(20000, 20000))).toEqual({ error: "too_many_pixels" });
  });

  it("refuses an icon", () => {
    expect(analyseImage(jpegOf(64, 64))).toEqual({ error: "too_small" });
  });

  it("refuses HTML and SVG by their bytes", () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(analyseImage(enc("<html><script>alert(1)</script></html>"))).toEqual({
      error: "not_image",
    });
    expect(
      analyseImage(enc('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"/>')),
    ).toEqual({ error: "not_image" });
  });

  it("keeps the header and drops the hash when the body is corrupt", () => {
    const good = jpegOf(600, 400);
    const bad = good.slice(0, 700); // header intact, scan data cut short
    for (let i = 400; i < 700; i++) bad[i] = 0xaa;
    const r = analyseImage(bad);
    if ("error" in r) throw new Error(r.error);
    expect(r.header.width).toBe(600);
    expect(r.phash).toBeUndefined();
    expect(r.thumb).toBeUndefined();
  });

  it("composites PNG transparency onto white", () => {
    const clear = analyseImage(encodePng(new Uint8Array(300 * 300 * 4), 300, 300));
    if ("error" in clear) throw new Error(clear.error);
    // All transparent is a flat white picture: every grid cell equal, so no gradient bits.
    expect(clear.phash).toBe("0000000000000000");
    const half = analyseImage(encodePng(rgba(300, 300, 128), 300, 300));
    expect("error" in half).toBe(false);
  });
});

describe("imageForModel", () => {
  it("shrinks a wide image to 1568 px as a JPEG", () => {
    const r = imageForModel(encodePng(rgba(3000, 200), 3000, 200));
    expect(r?.mime).toBe("image/jpeg");
    expect(readImageHeader(r!.bytes)?.width).toBe(1568);
  });

  it("sends a small JPEG as it is and a small PNG as a JPEG", () => {
    const j = jpegOf(500, 400);
    expect(imageForModel(j)?.bytes).toBe(j);
    expect(imageForModel(encodePng(rgba(300, 300), 300, 300))?.mime).toBe("image/jpeg");
  });

  it("passes a small undecodable format through and refuses junk", () => {
    const png = PNG.sync.write(new PNG({ width: 2, height: 2 }));
    expect(imageForModel(new Uint8Array(png))).toBeDefined();
    expect(imageForModel(new TextEncoder().encode("<html>"))).toBeNull();
  });
});
