import { createServerFn } from "@tanstack/react-start";
import type { DiscoveryView } from "@/entities/source/discovery-view";

export interface DiscoveryPanelView extends DiscoveryView {
  /** Whether the loop is on; off means it finds and changes nothing. */
  enabled: boolean;
}

/**
 * What source discovery has considered: adopted, withdrawn, removed, turned down, blocked, below
 * the bar, or waiting for the next run. Read-only: nothing is fetched and nothing is written.
 */
export const fetchDiscoveryCandidates = createServerFn({ method: "GET" }).handler(
  async (): Promise<DiscoveryPanelView> => {
    const { readDiscoveryView } = await import("@/shared/infra/sources/source-discovery.server");
    return readDiscoveryView();
  },
);
