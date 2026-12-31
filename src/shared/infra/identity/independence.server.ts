import { independenceContext } from "@/entities/drone/independence-context";
import type { IndependenceContext } from "@/entities/drone/verification-sources";
import { outletKey } from "@/entities/source/outlet-record";
import { ECHO_WINDOW_DAYS, echoSteps, type EchoSnapshot } from "@/entities/source/echo-network";
import type { MonitoredSource } from "@/entities/source/types";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import { inSteps } from "@/shared/infra/event-loop";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalSourceRepository } from "@/shared/infra/storage/local-repository";

/** Most posts one snapshot reads. A window over the cap is cut at its oldest posts. */
export const ECHO_POST_LIMIT = 200_000;

export interface LoadedIndependence {
  ctx: IndependenceContext;
  snapshot?: EchoSnapshot;
  /** One line for the task-run summary: what the counting knew, or what it could not load. Read at the end of the run: it counts what was set aside. */
  readonly note: string;
}

/**
 * The independence context for one run of an identity loop, loaded once. It is never allowed to
 * block a loop and never to count more loosely than the counting without it: when the archive
 * cannot be read the loop runs on attribution (and probation) alone and says so; when the sources
 * cannot be read there is no probation set and no handle resolution, and it says so.
 */
export async function loadIndependence(
  documents: ServerDocumentStore,
  now: Date = new Date(),
): Promise<LoadedIndependence> {
  const notes: string[] = [];
  let sources: MonitoredSource[] | undefined;
  try {
    const repo = new LocalSourceRepository();
    await repo.attach(documents);
    sources = repo.list();
  } catch (e) {
    notes.push(`sources unavailable (${(e as Error).message}): no probation set`);
  }
  let snapshot: EchoSnapshot | undefined;
  try {
    const since = new Date(now.getTime() - ECHO_WINDOW_DAYS * 86_400_000).toISOString();
    const rows = await serverServices().echo.echoPosts(since, ECHO_POST_LIMIT);
    const ctx = independenceContext(sources, undefined, now.getTime());
    snapshot = await inSteps(
      echoSteps(rows, {
        at: now.toISOString(),
        ...(ctx.resolver ? { resolver: ctx.resolver } : {}),
      }),
    );
    notes.unshift(`${snapshot.networks.length} echo network(s) over ${snapshot.posts} posts`);
  } catch (e) {
    notes.unshift(`attribution only (echo snapshot unavailable: ${(e as Error).message})`);
  }
  // Gap-only outlets are read over the whole archive, not the cached window: a window can hold only
  // an established outlet's gap posts (wrongly gap-only) or miss a gap-only outlet that scrolled
  // out. Whatever a monitored source answers to is established, whatever else was collected.
  let gapOnly: Set<string> | undefined;
  try {
    gapOnly = new Set<string>();
    const other = new Set<string>();
    for (const r of await serverServices().echo.outletCollection()) {
      const k = outletKey(r.outlet);
      if (!k) continue;
      (r.other > 0 ? other : gapOnly).add(k);
    }
    for (const s of sources ?? []) other.add(outletKey(s.name));
    for (const k of other) gapOnly.delete(k);
  } catch (e) {
    gapOnly = undefined;
    notes.push(`gap-only outlets unavailable (${(e as Error).message}): not set aside`);
  }
  const ctx = independenceContext(sources, snapshot, now.getTime(), gapOnly);
  return {
    // An empty set is an answer: every outlet with a searched page is followed.
    ctx: gapOnly ? { ...ctx, gapOnly } : ctx,
    ...(snapshot ? { snapshot } : {}),
    get note() {
      const aside = [
        ...(gapOnly?.size ? [`${gapOnly.size} gap-only outlet(s) never a witness`] : []),
        ...(ctx.tally?.gapPosts.size
          ? [`${ctx.tally.gapPosts.size} gap-only post(s) set aside`]
          : []),
        ...(ctx.tally?.suspectPosts.size
          ? [`${ctx.tally.suspectPosts.size} flagged post(s) set aside`]
          : []),
      ];
      return `independence: ${[...notes, ...aside].join("; ")}`;
    },
  };
}
