import type { RawDispatch } from "@/entities/dispatch/types";
import { ANALYST_SOURCE } from "@/entities/drone/claim-review";
import { applyHeldToClaim } from "@/entities/drone/verification-held";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import type { VerificationRunReport } from "@/shared/contracts/verification";
import { recordVerificationRunEvent } from "@/shared/infra/autonomy/ledger.server";
import { readHeldSet } from "@/shared/infra/evaluation/verifier-path-brake.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { needsVerification } from "./backfill";
import { stampSearched } from "./search-witness.server";
import { runCatalogueVerification, verificationReport } from "./run";

/**
 * Deterministic verification on the server, against the whole archive.
 *
 * The browser holds only the newest posts (the store caps what it loads), so a run there judged
 * every claim from an older post "not in the archive" while its post was in the database. Here the
 * post text is read straight from the archive - only the posts the pending claims can come from,
 * so an hourly run over a settled catalogue reads almost nothing.
 *
 * Writes go through the drone repository, so each one carries the revision it read and a conflict
 * with an analyst's edit replays verification onto the stored copy instead of overwriting it.
 *
 * The same pass applies the held verifier paths (verification-held.ts): the nightly
 * `verification:paths` loop holds a pass path in the ledger, and this run, which is the only
 * writer of verdicts on stored claims, marks the claims on it and takes the marker off when the
 * hold ends. A claim whose verdict is also outdated is written once, with both. That needs no post,
 * so a claim that only needs a marker is not "pending" in the sense of `postsFor`.
 */

/** A claim this run must look at: a machine claim the current verifier has not judged. */
const pending = (c: SpecClaim) =>
  needsVerification(c) && c.source !== ANALYST_SOURCE && c.extractionEngine !== "analyst";

/** The URL a claim's "Outlet · URL" source names, which the backfill links unlinked claims by. */
const sourceUrl = (source: string) => {
  const at = source.lastIndexOf(" · ");
  return at >= 0 ? source.slice(at + 3).trim() : "";
};

/**
 * The posts the pending claims of `drones` can be checked against: each claim's own post, and
 * for a claim written without one, every post carrying its URL - all of them, so the backfill
 * still sees when a source names two posts and leaves that claim unlinked. A post whose text was
 * emptied (irrelevant, or a duplicate stub) is fetched only by its own id, and only when it still
 * carries a content hash: a stub shares its URL with the original post, so matching it by URL would
 * make a claim look ambiguous to the linker. It has no text to check against.
 */
export async function postsFor(drones: readonly Drone[]): Promise<RawDispatch[]> {
  const claims = drones.flatMap((d) => d.specs.flatMap((s) => s.claims.filter(pending)));
  const ids = [...new Set(claims.flatMap((c) => (c.sourceId ? [c.sourceId] : [])))];
  const urls = [
    ...new Set(claims.flatMap((c) => (c.sourceId ? [] : [sourceUrl(c.source)]).filter(Boolean))),
  ];
  if (!ids.length && !urls.length) return [];
  const rows = await serverServices().verification.postsForVerification(ids, urls);
  return rows.map(
    (r) =>
      ({
        id: r.id,
        sourceName: r.sourceName ?? "",
        url: r.url ?? "",
        text: r.text ?? "",
        ...(r.imageText?.length ? { imageText: r.imageText } : {}),
        ...(r.contentHash ? { contentHash: r.contentHash } : {}),
      }) as RawDispatch,
  );
}

/** A machine claim whose stored verdict needs its held marker put on or taken off. */
const needsMarker = (held: ReadonlySet<string> | undefined) => (c: SpecClaim) =>
  !!held && applyHeldToClaim(c, held) !== c;

const verifyPending = async (
  drones: LocalDroneRepository,
  held: ReadonlySet<string> | undefined,
) => {
  const posts = await postsFor(drones.list());
  return runCatalogueVerification(
    { drones, dispatches: { list: () => posts }, ...(held ? { held } : {}) },
    recordVerificationRunEvent,
  );
};

export async function runServerVerification(): Promise<VerificationRunReport> {
  const { backend } = serverServices();
  if (!backend.capabilities.sql)
    throw new Error("Server verification needs DATABASE_URL (PostgreSQL)");
  const drones = new LocalDroneRepository();
  const documents = await backend.documents();
  await drones.attach(documents);
  // Undefined when the ledger cannot be read: the markers then stay as they are.
  const held = await readHeldSet();
  const marker = needsMarker(held);
  // Nothing for this verifier to judge or mark: the stored coverage, nothing read, nothing written.
  const settled = !drones
    .list()
    .some((d) => d.specs.some((s) => s.claims.some((c) => pending(c) || marker(c))));
  // In the browser the shell shows a rejected write; here nothing would, so the run collects them.
  const failures: string[] = [];
  const off = drones.onStorageError((message) => failures.push(message));
  try {
    const report = settled
      ? verificationReport(drones.list(), {
          at: new Date().toISOString(),
          checked: 0,
          changed: 0,
          missingText: 0,
        })
      : await verifyPending(drones, held);
    // Also over settled claims: another report may have come to vouch for a searched figure.
    await stampSearched(drones, documents);
    // The writes are queued by the repository; the task is not done until they have landed.
    await drones.flush();
    if (failures.length)
      throw new Error(`${failures.length} write(s) failed: ${failures.slice(0, 3).join("; ")}`);
    return report;
  } finally {
    off();
  }
}
