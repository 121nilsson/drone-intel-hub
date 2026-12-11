import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsMediaStore } from "@/shared/infra/media/fs-media-store.server";
import { nullMediaStore } from "@/shared/infra/media/null-media-store";

const ID = "ab" + "0123456789".repeat(6).slice(0, 58) + "cdef";
let base: string;
let root: string;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "media-"));
  root = join(base, "root");
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("fs media store", () => {
  it("puts, gets, falls back when there is no thumbnail, removes and lists", async () => {
    const s = createFsMediaStore(root);
    expect(await s.list()).toEqual([]);
    await s.put(ID, "original", new Uint8Array([1, 2, 3]));
    expect(await s.get(ID, "original")).toEqual(new Uint8Array([1, 2, 3]));
    expect(await s.get(ID, "thumb")).toBeNull();
    await s.put(ID, "thumb", new Uint8Array([9]));
    expect(await s.get(ID, "thumb")).toEqual(new Uint8Array([9]));
    expect(await s.list()).toEqual([ID]);
    await s.remove(ID);
    expect(await s.get(ID, "original")).toBeNull();
    expect(await s.get(ID, "thumb")).toBeNull();
    expect(await s.list()).toEqual([]);
    await s.remove(ID); // not an error
  });

  it("leaves no temp file behind", async () => {
    const s = createFsMediaStore(root);
    await s.put(ID, "original", new Uint8Array([1]));
    expect(await readdir(join(root, ID.slice(0, 2)))).toEqual([ID]);
  });

  it("refuses an id that is not a lower-case SHA-256 and writes nothing outside the root", async () => {
    const s = createFsMediaStore(root);
    const bad = ["../x", "..", ID.toUpperCase(), ID + ".jpg", ID.slice(1), "", `${ID}/../../y`];
    for (const id of bad) {
      await expect(s.put(id, "original", new Uint8Array([1]))).rejects.toThrow();
      await expect(s.get(id, "original")).rejects.toThrow();
      await expect(s.remove(id)).rejects.toThrow();
    }
    expect(await readdir(base)).toEqual([]);
  });

  it("is only an id away from nothing: the folder is made on the first write", async () => {
    expect(existsSync(root)).toBe(false);
    await createFsMediaStore(root).put(ID, "original", new Uint8Array([1]));
    expect(existsSync(join(root, "ab", ID))).toBe(true);
  });
});

describe("null media store", () => {
  it("says why and stores nothing", async () => {
    const s = nullMediaStore("MEDIA_DIR is not set");
    expect(s.available).toBe(false);
    expect(s.unavailable).toBe("MEDIA_DIR is not set");
    expect(await s.get(ID, "original")).toBeNull();
    expect(await s.list()).toEqual([]);
    await expect(s.put(ID, "original", new Uint8Array([1]))).rejects.toThrow();
  });
});
