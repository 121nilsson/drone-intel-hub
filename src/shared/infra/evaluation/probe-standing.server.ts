import type { ProbeRow } from "@/shared/contracts/probe-repo";
import { PIPELINE_VERSION } from "@/shared/infra/ingest/pipeline-version";
import { serverServices } from "@/shared/infra/server-services.server";
import { gradedAlike } from "./probe-grade";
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

/**
 * Only checks graded by the rules in force (PROBE_GRADER_VERSION): the same reading graded two ways
 * would look like a change of the chain. A failed probe was not graded, so it is kept.
 */
const graded = async (): Promise<ProbeRow[]> =>
  (await serverServices().probes.graded(PROBE_RETENTION_DAYS)).filter(
    (r) => r.kind === "error" || gradedAlike(r),
  );

/** What the comparison needs of a model route in force. */
export interface RouteInForce {
  appliedAt: string;
  model: string;
  previous?: { model: string } | null;
}

/** A later change the probes cannot tell from the one asked about: a hint applied to a language. */
export interface LaterChange {
  language: string;
  appliedAt: string;
}

/**
 * The probes before and after a model route was applied, under one pipeline version. "After" is
 * every post probed since: the probes follow the route, and a post the routed model could not
 * read (so the heuristic's answer was kept) is the route's doing too. Only a post the pair it
 * replaced answered instead, which is the provider chain falling through, is left out, and so
 * is a post in a language that got an extraction hint after the route: that reading has two
 * changes behind it and says nothing about either.
 */
export async function shiftSince(
  route: RouteInForce,
  pipeline: string = PIPELINE_VERSION,
  later: readonly LaterChange[] = [],
): Promise<ProbeShift> {
  const at = Date.parse(route.appliedAt);
  const rows = (await graded()).filter((r) => r.pipeline === pipeline);
  const fellThrough = (r: ProbeRow) =>
    !!route.previous &&
    routeNames(r.route, route.previous.model) &&
    !routeNames(r.route, route.model);
  const hints = later
    .map((c) => ({ language: c.language, at: Date.parse(c.appliedAt) }))
    .filter((c) => c.at > at);
  const confounded = (r: ProbeRow) =>
    hints.some((c) => c.language === r.language && Date.parse(r.probedAt) >= c.at);
  return pairedShift(
    rows.filter((r) => Date.parse(r.probedAt) < at),
    rows.filter((r) => Date.parse(r.probedAt) >= at && !fellThrough(r) && !confounded(r)),
  );
}

/**
 * The probes before and after a moment under one pipeline version: what a change applied at that
 * moment (an extraction hint) did to the known answers. `language` keeps the posts the change
 * reached, and `until` ends the "after" side where the next change began, so the probes speak
 * against the latest change only. A hint applied under an earlier pipeline version has no
 * "before" side here and is not judged by the probes; its hold-out still judges it.
 */
export async function shiftAcross(
  moment: string,
  opts: { language?: string; until?: string; pipeline?: string } = {},
): Promise<ProbeShift> {
  const at = Date.parse(moment);
  const until = opts.until ? Date.parse(opts.until) : Infinity;
  const pipeline = opts.pipeline ?? PIPELINE_VERSION;
  const rows = (await graded()).filter(
    (r) => r.pipeline === pipeline && (!opts.language || r.language === opts.language),
  );
  return pairedShift(
    rows.filter((r) => Date.parse(r.probedAt) < at),
    rows.filter((r) => Date.parse(r.probedAt) >= at && Date.parse(r.probedAt) < until),
  );
}

/**
 * The probes under the version the archive is in and under this version. `baselines` are the
 * versions the stale posts carry, the most common first; the comparison is with the first of
 * them the probes ever read, since a version from before the probes were stamped, older than
 * their retention, or graded by other rules has nothing to compare. Undefined when none of them was probed.
 */
export async function pipelineShift(
  baselines: readonly string[],
  pipeline: string = PIPELINE_VERSION,
): Promise<{ baseline: string; shift: ProbeShift } | undefined> {
  const rows = await graded();
  for (const baseline of baselines) {
    if (baseline === pipeline) continue;
    const before = rows.filter((r) => r.pipeline === baseline);
    // Failed probes alone are no baseline: nothing in them can be compared.
    if (!before.some((r) => r.kind !== "error")) continue;
    return {
      baseline,
      shift: pairedShift(
        before,
        rows.filter((r) => r.pipeline === pipeline),
      ),
    };
  }
  return undefined;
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
