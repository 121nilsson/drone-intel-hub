import type { MediaStore } from "@/shared/contracts/media-store";

/** Used when there is no folder for images: nothing is stored or served, and callers say why. */
export function nullMediaStore(reason: string): MediaStore {
  return {
    available: false,
    unavailable: reason,
    async put() {
      throw new Error(`images are not stored: ${reason}`);
    },
    async get() {
      return null;
    },
    async remove() {},
    async list() {
      return [];
    },
  };
}
