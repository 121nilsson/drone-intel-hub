import type { MediaRepo } from "@/shared/contracts/media-store";

/** Used when the backend has no SQL database: no records, writes do nothing. */
export const nullMediaRepo: MediaRepo = {
  async get() {
    return null;
  },
  async getMany() {
    return [];
  },
  async insert() {},
  async markRemoved() {},
  async removedPhotos() {
    return [];
  },
  async restore() {},
  async storedBytes() {
    return { today: 0, total: 0 };
  },
  async stats() {
    return { files: 0, bytes: 0, removed: 0, read: 0, unread: 0, byDay: [] };
  },
  async orphans() {
    return [];
  },
  async unhashed() {
    return [];
  },
  async setFingerprint() {},
  async unread() {
    return [];
  },
  async setReading() {},
  async noteReadFailure() {},
  async postsWithPictures() {
    return [];
  },
  async comparedPairs() {
    return [];
  },
  async savePairs() {},
  async copiesOf() {
    return new Map();
  },
  async rejectPairs() {
    return 0;
  },
  async withResemblance() {
    return [];
  },
  async resembling() {
    return [];
  },
  async setVerdict() {
    return null;
  },
  async library() {
    return {
      images: [],
      total: 0,
      counts: {
        all: 0,
        set_aside: 0,
        junk: 0,
        unsure: 0,
        missed: 0,
        wrong: 0,
        people: 0,
        unread: 0,
        marked: 0,
        linked: 0,
      },
    };
  },
  async linked() {
    return [];
  },
};
