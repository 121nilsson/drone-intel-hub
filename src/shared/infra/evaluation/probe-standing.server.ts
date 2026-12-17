import type { ProbeRow } from "@/shared/contracts/probe-repo";
import { PIPELINE_VERSION } from "@/shared/infra/ingest/pipeline-version";
import { serverServices } from "@/shared/infra/server-services.server";
import {
  pairedShift,
  PROBE_RETENTION_DAYS,
  routeNames,
  unpaired,
  type ProbeShift,
} from "./probe-standing";

/**
 * The one reader of the probe results for loops. It asks the repository for graded rows only
 * (`ProbeRepo.graded`), which never include a post from the audit seed set: nothing that learns
 * or decides may read the seed set, and the seed probes are a measurement for the page alone.
 */

const graded = (): Promise<ProbeRow[]> => serverServices().probes.graded(PROBE_RETENTION_DAYS);

/** What the comparison needs of a model route in force. */
export interface RouteInForce {
  appliedAt: string;
  model: string;
  previous?: { model: string } | null;
}

/**
 * The probes before and after a model route was applied, under one pipeline version. "After" is
 * every post probed since: the probes follow the route, and a post the routed model could not
 * read (so the heuristic's answer was kept) is the route's doing too. Only a post the pair it
 * replaced answered instead, which is the provider chain falling through, is left out.
 */
export async function shiftSince(
  route: RouteInForce,
  pipeline: string = PIPELINE_VERSION,
): Promise<ProbeShift> {
  const at = Date.parse(route.appliedAt);
  const rows = (await graded()).filter((r) => r.pipeline === pipeline);
  const fellThrough = (r: ProbeRow) =>
    !!route.previous &&
    routeNames(r.route, route.previous.model) &&
    !routeNames(r.route, route.model);
  return pairedShift(
    rows.filter((r) => Date.parse(r.probedAt) < at),
    rows.filter((r) => Date.parse(r.probedAt) >= at && !fellThrough(r)),
  );
}

/**
 * The probes under `baseline` (the version the archive is in) and under this version. Undefined
 * when the baseline was never probed, so there is nothing to compare with.
 */
export async function pipelineShift(
  baseline: string | undefined,
  pipeline: string = PIPELINE_VERSION,
): Promise<ProbeShift | undefined> {
  if (!baseline || baseline === pipeline) return undefined;
  const rows = await graded();
  const before = rows.filter((r) => r.pipeline === baseline);
  if (!before.length) return undefined;
  return pairedShift(
    before,
    rows.filter((r) => r.pipeline === pipeline),
  );
}

/**
 * The fixtures a comparison is waiting for: read under `baseline` and not yet under this version,
 * and read before each of `since` (a route's `appliedAt`) under this version and not after it.
 */
export async function awaitingPair(
  input: { baseline?: string | undefined; since?: readonly string[] },
  pipeline: string = PIPELINE_VERSION,
): Promise<Set<string>> {
  const rows = await graded();
  const current = rows.filter((r) => r.pipeline === pipeline);
  const out = new Set<string>();
  if (input.baseline && input.baseline !== pipeline)
    for (const id of unpaired(
      rows.filter((r) => r.pipeline === input.baseline),
      current,
    ))
      out.add(id);
  for (const moment of input.since ?? []) {
    const at = Date.parse(moment);
    for (const id of unpaired(
      current.filter((r) => Date.parse(r.probedAt) < at),
      current.filter((r) => Date.parse(r.probedAt) >= at),
    ))
      out.add(id);
  }
  return out;
}
