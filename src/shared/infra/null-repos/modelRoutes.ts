import type { ModelRouteRepo } from "@/shared/contracts/model-route-repo";

/** Used when the backend has no SQL database: no routes, so the configured order always applies. */
export const nullModelRouteRepo: ModelRouteRepo = {
  async all() {
    return [];
  },
  async put() {},
  async remove() {},
};
