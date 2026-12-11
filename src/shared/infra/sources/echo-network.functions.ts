import { createServerFn } from "@tanstack/react-start";
import type { EchoSnapshot } from "@/entities/source/echo-network";

export interface EchoNetworksView {
  /** Null when the archive could not be read; `note` then says why. */
  snapshot: EchoSnapshot | null;
  note: string;
}

/** The echo networks the identity gates count as one witness each. Read-only. */
export const fetchEchoNetworks = createServerFn({ method: "GET" }).handler(
  async (): Promise<EchoNetworksView> => {
    const { serverServices } = await import("@/shared/infra/server-services.server");
    const { loadIndependence } = await import("@/shared/infra/identity/independence.server");
    const loaded = await loadIndependence(await serverServices().backend.documents());
    return { snapshot: loaded.snapshot ?? null, note: loaded.note };
  },
);
