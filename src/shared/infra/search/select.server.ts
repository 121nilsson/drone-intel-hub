import type { WebSearch } from "@/shared/contracts/web-search";
import { searchEnv } from "@/shared/infra/config.server";
import { nullWebSearch } from "@/shared/infra/null-repos/webSearch";
import { createBraveSearch } from "./brave";
import { createSearxngSearch } from "./searxng";

/** The provider the environment selects: Brave when it has a key, else SearXNG, else none. */
export function createWebSearch(): WebSearch {
  const env = searchEnv();
  if (env.braveApiKey) return createBraveSearch(env.braveApiKey);
  if (env.searxngUrl) return createSearxngSearch(env.searxngUrl);
  return nullWebSearch;
}
