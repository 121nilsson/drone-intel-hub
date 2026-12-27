import type { RawDispatch } from "@/entities/dispatch/types";
import { applyHeldToClaim } from "@/entities/drone/verification-held";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import { VERIFIER_VERSION } from "@/entities/drone/verification";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { VerificationRunReport } from "@/shared/contracts/verification";
import {
  recordAutonomyEvent,
  recordVerificationRunEvent,
} from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { readHeldSet } from "@/shared/infra/evaluation/verifier-path-brake.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { byMachine, needsVerification, type VerdictMove } from "./backfill";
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
const pending = (c: SpecClaim) => needsVerification(c) && byMachine(c);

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
export async function postsFor(
  drones: readonly Drone[],
  wanted: (c: SpecClaim) => boolean = pending,
): Promise<RawDispatch[]> {
  const claims = drones.flatMap((d) => d.specs.flatMap((s) => s.claims.filter(wanted)));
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

/** The catalogue open for a verification run; every write it queued has landed when it returns. */
async function withCatalogue<T>(
  run: (
    drones: LocalDroneRepository,
    documents: ServerDocumentStore,
    held: ReadonlySet<string> | undefined,
  ) => Promise<T>,
): Promise<T> {
  const { backend } = serverServices();
  if (!backend.capabilities.sql)
    throw new Error("Server verification needs DATABASE_URL (PostgreSQL)");
  const drones = new LocalDroneRepository();
  const documents = await backend.documents();
  await drones.attach(documents);
  // Undefined when the ledger cannot be read: the markers then stay as they are.
  const held = await readHeldSet();
  // In the browser the shell shows a rejected write; here nothing would, so the run collects them.
  const failures: string[] = [];
  const off = drones.onStorageError((message) => failures.push(message));
  try {
    const result = await run(drones, documents, held);
    // The writes are queued by the repository; the task is not done until they have landed.
    await drones.flush();
    if (failures.length)
      throw new Error(`${failures.length} write(s) failed: ${failures.slice(0, 3).join("; ")}`);
    return result;
  } finally {
    off();
  }
}

export const runServerVerification = (): Promise<VerificationRunReport> =>
  withCatalogue(async (drones, documents, held) => {
    const marker = needsMarker(held);
    // Nothing for this verifier to judge or mark: the stored coverage, nothing read or written.
    const settled = !drones
      .list()
      .some((d) => d.specs.some((s) => s.claims.some((c) => pending(c) || marker(c))));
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
    return report;
  });

export interface RejudgeReport {
  ran: boolean;
  reason?: string;
  checked: number;
  /** Figures that no longer pass, and that pass now. */
  lost: number;
  gained: number;
  /** Verdicts over the cap, left for the next night. */
  over: number;
}

/**
 * Verdicts one night may change. An ordinary day's names moved 2 of 6,113 in five hours; the arrival
 * or the end of a much used name ("Geran", 16) stays under it. More than that in one night is
 * spread over several, so the nightly invariants can take a wrong name back in between.
 */
export const REJUDGE_CAP = 50;

/**
 * The nightly second look: every claim whose post is stored is judged again, against the names the
 * catalogue has tonight. The hourly run judges a claim once per verifier version, and until
 * 2026-12-27 nothing looked again: 17 figures stood as passed that the same rules no longer passed,
 * because the system the post named had been added after the verdict. It takes a verdict back both
 * ways, so a name that is removed gives back what it had held. The verifier and its rules are the
 * same as every other run's; an analyst's figures and verdicts are not touched. The way back is the
 * undo of the decision about the name (an alias, a merge, a retirement): the next night follows it.
 */
export async function rejudgeCatalogue(): Promise<RejudgeReport> {
  if (!autonomySwitchEnabled("verdict_rejudge"))
    return { ran: false, reason: "switched off", checked: 0, lost: 0, gained: 0, over: 0 };
  let moves: readonly VerdictMove[] = [];
  let over = 0;
  const report = await withCatalogue(async (drones, _documents, held) => {
    const posts = await postsFor(drones.list(), byMachine);
    return runCatalogueVerification(
      {
        drones,
        dispatches: { list: () => posts },
        rejudgeCap: REJUDGE_CAP,
        ...(held ? { held } : {}),
      },
      recordVerificationRunEvent,
      (m, left) => {
        moves = m;
        over = left;
      },
    );
  }).catch(async (e: unknown) => {
    // Some of the writes may have landed, and tonight is the only time they are seen as changes.
    if (moves.length) await recordMoves(await landed(moves), over);
    throw e;
  });
  await recordMoves(moves, over);
  return { ran: true, checked: report.checked, ...countMoves(moves), over };
}

const countMoves = (moves: readonly VerdictMove[]) => ({
  lost: moves.filter((m) => m.from === "verified").length,
  gained: moves.filter((m) => m.to === "verified").length,
});

/** The moves the stored catalogue shows. */
async function landed(moves: readonly VerdictMove[]): Promise<VerdictMove[]> {
  const drones = new LocalDroneRepository();
  await drones.attach(await serverServices().backend.documents());
  const byId = new Map(drones.list().map((d) => [d.id, d]));
  return moves.filter((m) =>
    byId
      .get(m.droneId)
      ?.specs.some(
        (s) =>
          s.key === m.specKey &&
          s.claims.some((c) => c.id === m.claimId && c.verification?.state === m.to),
      ),
  );
}

async function recordMoves(moves: readonly VerdictMove[], over: number): Promise<void> {
  if (!moves.length) return;
  const { lost, gained } = countMoves(moves);
  const other = moves.length - lost - gained;
  await recordAutonomyEvent({
    action: "verdicts_rejudged",
    actor: `verifier:${VERIFIER_VERSION}`,
    actorKind: "verifier",
    targetCollection: "drones",
    targetId: "catalogue",
    verdict: "changed",
    before: { verdicts: moves.map((m) => `${label(m)}: ${m.from}`) },
    after: {
      verdicts: moves.map((m) => `${label(m)}: ${m.to}${m.detail ? ` (${m.detail})` : ""}`),
      lost,
      gained,
      other,
      over,
    },
    reason:
      `Stored figures judged again as the catalogue is now: ${lost} no longer pass, ${gained} pass now` +
      (other ? `, ${other} did not pass and still do not, for another reason` : "") +
      (over ? `; ${over} more would change and are left for the next night` : ""),
    // Undoing the decision about the name undoes it the next night.
    reversible: false,
  });
}

const label = (m: VerdictMove) => `${m.droneName}, ${m.specKey} ${m.value}`;
