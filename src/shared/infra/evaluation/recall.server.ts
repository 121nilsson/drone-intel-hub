import {
  archiveTerms,
  buildRecallReport,
  matchReference,
  referenceSystemFromCard,
  type ArchiveState,
  type RecallMatch,
  type RecallReport,
} from "@/entities/drone/recall";
import type { Drone } from "@/entities/drone/types";
import { serverServices } from "@/shared/infra/server-services.server";
import { fetchReferenceCatalog, fetchReferenceYears } from "@/shared/infra/wikipedia/server";

/**
 * Weekly recall of the catalogue against the Wikidata reference: what the catalogue holds of the
 * systems an independent list names, and for the rest whether the archive ever mentioned them.
 * It changes no catalogue data and calls no model. What it lets the system do: the list of
 * missing systems (`serverServices().recall.missing()`) is what a gap-collection loop searches
 * for, and the `seen_not_catalogued` names are the ones to re-queue.
 *
 * A reference that failed to load, or came back with under half of the last run's systems, would
 * show up as a recall collapse that is really a fetch problem, so it stores nothing.
 */

/** A run with fewer reference systems than this share of the previous run's is not stored. */
export const MIN_REFERENCE_SHARE = 0.5;
/** Names the archive is asked about in one run: each is a scan of the dispatches table. */
export const MAX_ARCHIVE_TERMS = 400;

export interface RecallRun {
  ran: boolean;
  reason: string;
  stored: boolean;
  /** Set when the reference could not be used; nothing was stored. */
  failure?: string;
  report?: RecallReport;
}

type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>;

const skipped = (reason: string): RecallRun => ({ ran: false, reason, stored: false });
const failed = (failure: string): RecallRun => ({
  ran: true,
  reason: failure,
  stored: false,
  failure,
});

export async function runRecall(
  opts: { now?: Date; fetchImpl?: FetchImpl; pauseMs?: number; maxTerms?: number } = {},
): Promise<RecallRun> {
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const fetchOpts = {
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    ...(opts.pauseMs !== undefined ? { pauseMs: opts.pauseMs } : {}),
  };

  const fetched = await fetchReferenceCatalog(fetchOpts);
  if (!fetched.ok) return failed(`Reference fetch failed: ${fetched.error}`);
  if (fetched.cards.length === 0) return failed("Reference fetch returned no systems");
  const previous = await services.recall.latest();
  if (previous && fetched.cards.length < previous.referenceCount * MIN_REFERENCE_SHARE) {
    return failed(
      `Reference fetch returned ${fetched.cards.length} systems, under half of the last run's ${previous.referenceCount}`,
    );
  }

  const years = await fetchReferenceYears(
    fetched.cards.map((c) => c.wikidataId),
    fetchOpts,
  );
  const reference = fetched.cards.map((c) => referenceSystemFromCard(c, years.get(c.wikidataId)));

  const documents = await services.backend.documents();
  const stored: Drone[] = ((await documents.load("drones")) ?? []).map((r) => r.doc);
  const matches = matchReference(reference, stored);

  const { states, asked, answered } = await askArchive(
    matches.filter((m) => !m.droneId),
    opts.maxTerms ?? MAX_ARCHIVE_TERMS,
  );
  const report = buildRecallReport(matches, states, {
    generatedAt: (opts.now ?? new Date()).toISOString(),
    truncated: fetched.truncated,
    asked,
    answered,
  });
  await services.recall.save(report);
  return { ran: true, reason: "stored", stored: true, report };
}

/**
 * What the archive says about each missing system. A system whose names were not all asked (the
 * per-run limit, or nothing worth asking) is unknown unless a name it did ask was found.
 */
async function askArchive(
  missing: readonly RecallMatch[],
  maxTerms: number,
): Promise<{ states: Map<string, ArchiveState>; asked: number; answered: boolean }> {
  const states = new Map<string, ArchiveState>();
  const perSystem = missing.map((m) => ({ qid: m.system.qid, terms: archiveTerms(m.system) }));
  // First names of every system before anyone's second name, so the limit cuts evenly.
  const queue: { qid: string; term: string }[] = [];
  const longest = Math.max(0, ...perSystem.map((s) => s.terms.length));
  for (let i = 0; i < longest; i++)
    for (const s of perSystem) if (s.terms[i]) queue.push({ qid: s.qid, term: s.terms[i]! });
  const chosen = queue.slice(0, maxTerms);
  const terms = [...new Set(chosen.map((c) => c.term))];
  const named = terms.length ? await serverServices().recall.namedInArchive(terms) : new Set();
  if (named === null) return { states, asked: 0, answered: false };

  const askedFor = new Map<string, number>();
  for (const c of chosen) {
    askedFor.set(c.qid, (askedFor.get(c.qid) ?? 0) + 1);
    if (named.has(c.term)) states.set(c.qid, "named");
  }
  for (const s of perSystem) {
    if (states.has(s.qid)) continue;
    const complete = s.terms.length > 0 && askedFor.get(s.qid) === s.terms.length;
    states.set(s.qid, complete ? "not_named" : "unknown");
  }
  return { states, asked: terms.length, answered: true };
}
