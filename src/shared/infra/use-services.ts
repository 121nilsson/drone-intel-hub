import { useContext, useEffect, useState, useSyncExternalStore } from "react";
import { catalogueView } from "@/entities/drone/identity-group";
import { systemNames } from "@/entities/drone/system-label";
import { Ctx } from "./services-context";

export type { Services } from "./services-context";

export function useServices() {
  const s = useContext(Ctx);
  if (!s) throw new Error("ServicesProvider missing");
  return s;
}

const never = () => () => {};

/**
 * False while this component hydrates, true after. A component that renders something only once
 * the store is attached must not do so during hydration: the server never attached, so its HTML
 * is the loading state, and a lazily loaded page can hydrate after the attach has finished.
 */
export function useHydrated() {
  return useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
}

/** Whether the repositories have attached their store, safe to render from during hydration. */
export function useAttached() {
  const { attached } = useServices();
  return useHydrated() && attached;
}

/*
 * Each list hook reads the live repository on the client and the seed snapshot while hydrating,
 * so the first client render equals the server's HTML whenever the page hydrates.
 */
export function useDrones() {
  const { drones, seed } = useServices();
  return useSyncExternalStore(
    (f) => drones.subscribe(f),
    () => catalogueView(drones.list()),
    () => catalogueView(seed.drones),
  );
}
/**
 * What to call each system on a page (entities/drone/system-label.ts). For showing, searching and
 * sorting: what is matched, compared or written uses the entry's own `name`.
 */
export function useSystemNames() {
  const { drones, seed } = useServices();
  return useSyncExternalStore(
    (f) => drones.subscribe(f),
    () => systemNames(drones.list()),
    () => systemNames(seed.drones),
  );
}
export function useCandidates() {
  const { candidates, seed } = useServices();
  return useSyncExternalStore(
    (f) => candidates.subscribe(f),
    () => (candidates.loaded ? candidates.list() : seed.candidates),
    () => seed.candidates,
  );
}
/** The pending candidates, and some that are not: see `LocalCandidateRepository.inQueue`. */
export function useQueueCandidates() {
  const { candidates, seed } = useServices();
  return useSyncExternalStore(
    (f) => candidates.subscribe(f),
    () => (candidates.queueLoaded ? candidates.inQueue() : seed.candidates),
    () => seed.candidates,
  );
}
/** What the candidates not among `useQueueCandidates` add up to; null when all are. */
export function useSettledFacts() {
  const { candidates } = useServices();
  return useSyncExternalStore(
    (f) => candidates.subscribe(f),
    () => candidates.settled,
    () => null,
  );
}
/**
 * Asks for the candidates and says whether they are here. They are not read at startup (see
 * `LocalCandidateRepository.attachLater`), so a component that reads or writes them waits for
 * "ready"; until then `useCandidates` is empty, which does not mean there are none. Ones loaded
 * long ago for another page are brought up to date first: a removal has to find every candidate.
 */
export function useCandidatesStatus(): "loading" | "ready" | "failed" {
  return useLoadedCandidates("all");
}
/** The same for `useQueueCandidates`: the page that shows the queue does not wait for the rest. */
export function useQueueStatus(): "loading" | "ready" | "failed" {
  return useLoadedCandidates("queue");
}
function useLoadedCandidates(which: "all" | "queue"): "loading" | "ready" | "failed" {
  const { candidates } = useServices();
  const attached = useAttached();
  const [failed, setFailed] = useState(false);
  const [waiting, setWaiting] = useState(() => candidates.behind);
  const loaded = useSyncExternalStore(
    (f) => candidates.subscribe(f),
    () => (which === "all" ? candidates.loaded : candidates.queueLoaded),
    () => false,
  );
  useEffect(() => {
    if (!attached) return;
    let live = true;
    // A catch-up that failed here can succeed in the next background refresh.
    const unsubscribe = candidates.subscribe(() => {
      if (!candidates.behind) setWaiting(false);
    });
    (which === "all" ? candidates.load() : candidates.loadQueue())
      .then(() => live && setWaiting(false))
      .catch((e: unknown) => {
        console.error("[store] the candidates could not be loaded", e);
        if (live) setFailed(true);
      });
    return () => {
      live = false;
      unsubscribe();
    };
  }, [attached, candidates, which]);
  if (attached && loaded && !waiting) return "ready";
  return failed ? "failed" : "loading";
}
export function useSources() {
  const { sources, seed } = useServices();
  return useSyncExternalStore(
    (f) => sources.subscribe(f),
    () => sources.list(),
    () => seed.sources,
  );
}
export function useTaxonomies() {
  const { taxonomies, seed } = useServices();
  return useSyncExternalStore(
    (f) => taxonomies.subscribe(f),
    () => taxonomies.terms(),
    () => seed.taxonomies,
  );
}
export function useTaxonomyCandidates() {
  const { taxonomyCandidates, seed } = useServices();
  return useSyncExternalStore(
    (f) => taxonomyCandidates.subscribe(f),
    () => taxonomyCandidates.list(),
    () => seed.taxonomyCandidates,
  );
}
export function useDispatches() {
  const { dispatches, seed } = useServices();
  return useSyncExternalStore(
    (f) => dispatches.subscribe(f),
    () => dispatches.list(),
    () => seed.dispatches,
  );
}
export function useProcurementList() {
  const { procurements, seed } = useServices();
  return useSyncExternalStore(
    (f) => procurements.subscribe(f),
    () => procurements.list(),
    () => seed.procurements,
  );
}
