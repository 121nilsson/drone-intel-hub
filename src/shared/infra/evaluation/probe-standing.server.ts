import type { ProbeRow } from "@/shared/contracts/probe-repo";
import { PIPELINE_VERSION } from "@/shared/infra/ingest/pipeline-version";
import { serverServices } from "@/shared/infra/server-services.server";
import { pairedShift, routeNames, type ProbeShift } from "./probe-standing";
import { PROBE_RETENTION_DAYS } from "./probes.server";

/**
 * The one reader of the probe results for loops. It asks the repository for graded rows only
 * (`ProbeRepo.graded`), which never include a post from the audit seed set: nothing that learns
 * or decides may read the seed set, and the seed probes are a measurement for the page alone.
 */

const graded = (): Promise<ProbeRow[]> => serverServices().probes.graded(PROBE_RETENTION_DAYS);

/**
 * The probes before and after a moment, under one pipeline version: what a model route applied at
 * that moment did to the known answers. "After" takes only the posts the route's model answered.
 */
export async function shiftSince(
  moment: string,
  model: string,
  pipeline: string = PIPELINE_VERSION,
): Promise<ProbeShift> {
  const at = Date.parse(moment);
  const rows = (await graded()).filter((r) => r.pipeline === pipeline);
  return pairedShift(
    rows.filter((r) => Date.parse(r.probedAt) < at),
    rows.filter((r) => Date.parse(r.probedAt) >= at && routeNames(r.route, model)),
  );
}

export interface PipelineShift {
  /** The version the current one is compared with: the other version probed most recently. */
  previous?: string;
  /** Undefined when no earlier version was ever probed, so there is nothing to compare with. */
  shift?: ProbeShift;
}

/** The probes under the previous pipeline version and under this one. */
export async function pipelineShift(pipeline: string = PIPELINE_VERSION): Promise<PipelineShift> {
  const rows = await graded();
  let previous: { pipeline: string; at: number } | undefined;
  for (const r of rows) {
    if (!r.pipeline || r.pipeline === pipeline) continue;
    const at = Date.parse(r.probedAt);
    if (!previous || at > previous.at) previous = { pipeline: r.pipeline, at };
  }
  if (!previous) return {};
  return {
    previous: previous.pipeline,
    shift: pairedShift(
      rows.filter((r) => r.pipeline === previous.pipeline),
      rows.filter((r) => r.pipeline === pipeline),
    ),
  };
}
