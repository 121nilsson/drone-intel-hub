import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  fetchEchoNetworks,
  type EchoNetworksView,
} from "@/shared/infra/sources/echo-network.functions";

/** The outlets that habitually carry each other's text; `view` is null until they are read. */
export function useEchoNetworks(): { view: EchoNetworksView | null; error: string | null } {
  const load = useServerFn(fetchEchoNetworks);
  const [view, setView] = useState<EchoNetworksView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    load()
      .then(setView)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "could not load"));
  }, [load]);
  return { view, error };
}
