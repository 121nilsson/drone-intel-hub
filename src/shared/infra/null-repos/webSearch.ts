import type { WebSearch } from "@/shared/contracts/web-search";

/** Used when neither BRAVE_SEARCH_API_KEY nor SEARXNG_URL is set: nothing is searched. */
export const nullWebSearch: WebSearch = {
  provider: "none",
  async search() {
    return [];
  },
};
