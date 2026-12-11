import { buildOriginResolver } from "@/entities/dispatch/attribution";
import { onProbation } from "@/entities/source/discovery";
import { networkIndex, type EchoSnapshot } from "@/entities/source/echo-network";
import { outletKey } from "@/entities/source/outlet-record";
import type { MonitoredSource } from "@/entities/source/types";
import type { IndependenceContext } from "./verification-sources";

/**
 * What the identity gates know about who is a witness: the monitored sources (what a cited handle
 * or host resolves to, and which are on probation) and the echo networks the archive shows. Both
 * are optional; with neither, attribution still applies. Pure: the server loops read the sources
 * and the archive (shared/infra/identity/independence.server.ts).
 */
export function independenceContext(
  sources: readonly MonitoredSource[] | undefined,
  snapshot: EchoSnapshot | undefined,
  now: number = Date.now(),
  gapOnly?: ReadonlySet<string>,
): IndependenceContext {
  const resolver = sources ? buildOriginResolver(sources) : undefined;
  // An outlet is on probation only when every feed of it is: one established feed vouches for it.
  const established = new Set<string>();
  const probation = new Set<string>();
  for (const s of sources ?? []) {
    const key = outletKey(s.name);
    if (!key) continue;
    if (onProbation(s, now)) probation.add(key);
    else established.add(key);
  }
  for (const k of established) probation.delete(k);
  const names = new Map<string, string>(Object.entries(snapshot?.names ?? {}));
  for (const [k, n] of resolver?.names ?? []) names.set(k, n);
  return {
    resolver,
    networks: snapshot ? networkIndex(snapshot.networks) : undefined,
    probation: sources ? probation : undefined,
    gapOnly: gapOnly?.size ? gapOnly : undefined,
    tally: { suspectPosts: new Set(), gapPosts: new Set() },
    names,
  };
}
