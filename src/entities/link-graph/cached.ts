import type { Drone } from "@/entities/drone/types";
import type { Procurement } from "@/entities/procurement/types";
import { linkGraphSteps } from "./build";
import type { LinkGraph } from "./types";

/** Every field of an entry that `buildLinkGraph` reads; a test holds it to that. */
export const GRAPH_FIELDS = [
  "id",
  "viewOf",
  "name",
  "cyrillic",
  "aliases",
  "manufacturer",
  "organizationLinks",
  "components",
  "relations",
  "relationCitations",
  "variantOfId",
  "variantIds",
  "counterpartIds",
] as const satisfies readonly (keyof Drone)[];

let last: { drones: readonly Drone[]; deals: readonly Procurement[]; key: string } | undefined;
let graph: LinkGraph | undefined;

/** The graph of exactly these lists, when it is the one built last. */
export const linkGraphIfBuilt = (
  drones: readonly Drone[],
  deals: readonly Procurement[],
): LinkGraph | undefined => (last?.drones === drones && last.deals === deals ? graph : undefined);

/**
 * The graph of these lists, a slice of work at a time: each call works for about `ms` and returns
 * the graph once it is done. A tab reads the store again every other minute and gets new objects
 * whether or not anything changed; when nothing the graph is made of has, it stays the same one.
 */
export function linkGraphOf(
  drones: readonly Drone[],
  deals: readonly Procurement[],
): (ms: number) => LinkGraph | undefined {
  let steps: ReturnType<typeof linkGraphSteps> | undefined;
  let key: string | undefined;
  return (ms) => {
    const built = linkGraphIfBuilt(drones, deals);
    if (built) return built;
    key ??= JSON.stringify([drones.map((d) => GRAPH_FIELDS.map((f) => d[f])), deals]);
    if (graph && last?.key === key) {
      last = { drones, deals, key };
      return graph;
    }
    steps ??= linkGraphSteps(drones, deals);
    for (const until = performance.now() + ms; performance.now() < until;) {
      const { done, value } = steps.next();
      if (!done) continue;
      graph = value;
      last = { drones, deals, key };
      return graph;
    }
    return undefined;
  };
}
