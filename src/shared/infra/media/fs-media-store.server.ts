import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isAssetId } from "@/entities/media/types";
import type { MediaStore, MediaVariant } from "@/shared/contracts/media-store";

/**
 * Image bytes in a folder: `<root>/<id[0..2]>/<id>` and `<id>.thumb`. The path is built from a
 * validated id only (64 lower-case hex digits), so nothing a post or a URL says can leave the root.
 */
export function createFsMediaStore(root: string): MediaStore {
  const checked = (id: string) => {
    if (!isAssetId(id)) throw new Error("not an asset id");
    return id;
  };
  const dir = (id: string) => join(root, id.slice(0, 2));
  const file = (id: string, variant: MediaVariant) =>
    join(dir(id), variant === "thumb" ? `${id}.thumb` : id);

  return {
    available: true,
    location: root,

    async put(id, variant, bytes) {
      checked(id);
      await mkdir(dir(id), { recursive: true });
      const target = file(id, variant);
      const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
      try {
        await writeFile(temp, bytes);
        await rename(temp, target);
      } catch (e) {
        await rm(temp, { force: true });
        throw e;
      }
    },

    async get(id, variant) {
      checked(id);
      try {
        return new Uint8Array(await readFile(file(id, variant)));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
    },

    async remove(id) {
      checked(id);
      await rm(file(id, "original"), { force: true });
      await rm(file(id, "thumb"), { force: true });
    },

    async list() {
      let shards: string[];
      try {
        shards = await readdir(root);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw e;
      }
      const ids: string[] = [];
      for (const shard of shards) {
        if (!/^[0-9a-f]{2}$/.test(shard)) continue;
        for (const name of await readdir(join(root, shard))) if (isAssetId(name)) ids.push(name);
      }
      return ids;
    },
  };
}
