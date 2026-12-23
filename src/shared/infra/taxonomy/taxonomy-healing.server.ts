import type { SupportPost } from "@/entities/drone/alias-support";
import {
  autoMappingInForce,
  clearedPropulsion,
  dueForLook,
  filledPropulsion,
  isOpenCandidate,
  lexiconCovers,
  reopenedCandidate,
  mappingHolds,
  setAsideCandidate,
  setAsideReason,
  settledByLexicon,
  TAXONOMY_AUTO_CATEGORY,
  TAXONOMY_RECHECK_MS,
  taxonomyGate,
  termsWithout,
  termUse,
  withAutoAlias,
  withAutoMapping,
  withdrawnMapping,
  withoutAutoAlias,
  withoutLoopAliases,
  type TermUse,
} from "@/entities/drone/taxonomy-healing";
import type { Drone } from "@/entities/drone/types";
import {
  DocumentConflictError,
  type CollectionMap,
  type ServerDocumentStore,
} from "@/shared/contracts/store";
import {
  lexiconOf,
  resolveTerm,
  termId,
  type StoredTaxonomyTerm,
  type TaxonomyCandidate,
  type TaxonomySetAsideReason,
} from "@/entities/normalization/taxonomy";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { loadIndependence } from "@/shared/infra/identity/independence.server";
import { serverServices } from "@/shared/infra/server-services.server";
import {
  LocalDroneRepository,
  LocalTaxonomyCandidateRepository,
  LocalTaxonomyRepository,
} from "@/shared/infra/storage/local-repository";

/**
 * The taxonomy loop (entities/drone/taxonomy-healing.ts): maps a propulsion string the lexicon
 * does not know onto an existing term when the reports settle it, takes the mapping back when they
 * stop, and sets aside the candidates that cannot resolve on their own.
 *
 * The same four things as for aliases: a switch (`taxonomy_healing`, and `taxonomy_drain` for the
 * setting aside), a deterministic gate that reads the reports and never a model, a marker on the
 * candidate and the term with a ledger event and a way back (the alias out, the filled ids
 * cleared), and a cap per run from the loop's own ledger. An analyst's undo on the Taxonomy page
 * vetoes the term for the string; the page cannot write the ledger, so this loop writes the
 * withdrawal on its next run and counts it as a reversal.
 */

export const MAX_TAXONOMY_MAPPINGS_PER_RUN = 10;
export const MAX_TAXONOMY_LOOKS_PER_RUN = 40;
export const POSTS_PER_TERM = 200;
export const TAXONOMY_ACTOR = "taxonomy:review";

export interface TaxonomyHealingReport {
  ran: boolean;
  reason: string;
  checked: number;
  mapped: string[];
  withdrawn: string[];
  /** Open candidates the lexicon now resolves (an alias added since they were recorded). */
  settled: string[];
  setAside: string[];
  /** What the independence counting knew this run. */
  independence?: string;
}

const skipped = (reason: string): TaxonomyHealingReport => ({
  ran: false,
  reason,
  checked: 0,
  mapped: [],
  withdrawn: [],
  settled: [],
  setAside: [],
});

type EventInput = Parameters<typeof recordAutonomyEvent>[0];

function withdrawnEvent(
  c: TaxonomyCandidate,
  reason: string,
  by: "loop" | "analyst",
  cleared: string[],
  reopened: string[],
  actor: string = by === "analyst" ? "analyst:taxonomy" : TAXONOMY_ACTOR,
): EventInput {
  return {
    action: "taxonomy_alias_withdrawn",
    actor,
    actorKind: by === "analyst" ? "analyst" : "system",
    targetCollection: "taxonomy_candidates",
    targetId: c.id,
    category: TAXONOMY_AUTO_CATEGORY,
    before: { rawTerm: c.rawTerm, target: c.auto?.target ?? null },
    after: { target: null, clearedEntries: cleared, reopened },
    reason,
    reversible: true,
  };
}

export async function runTaxonomyHealing(
  opts: { now?: Date; maxApply?: number; maxLooks?: number } = {},
): Promise<TaxonomyHealingReport> {
  const services = serverServices();
  const healing = autonomySwitchEnabled("taxonomy_healing");
  const drain = autonomySwitchEnabled("taxonomy_drain");
  if (!healing && !drain) return skipped("switched off");
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const maxLooks = opts.maxLooks ?? MAX_TAXONOMY_LOOKS_PER_RUN;

  const documents = await services.backend.documents();
  const terms = new LocalTaxonomyRepository();
  const candidates = new LocalTaxonomyCandidateRepository();
  const drones = new LocalDroneRepository();
  await Promise.all([
    terms.attach(documents),
    candidates.attach(documents),
    drones.attach(documents),
  ]);
  const failures: string[] = [];
  const offs = [terms, candidates, drones].map((r) => r.onStorageError((m) => failures.push(m)));

  const report: TaxonomyHealingReport = { ...skipped("ok"), ran: true };
  const events: EventInput[] = [];
  /** Mappings of the loop's that the lexicon took over this run, with what they rested on. */
  const handedOver: Array<{ id: string; auto: TaxonomyCandidate["auto"] }> = [];
  // Read at the end of the run: the note counts what the counting set aside.
  let independenceNote: (() => string) | undefined;

  /** Clear the ids only the alias gave; returns the entries touched. */
  const clearFilled = (raw: string, target: string, without: readonly StoredTaxonomyTerm[]) => {
    const touched: string[] = [];
    for (const d of drones.list()) {
      const next = clearedPropulsion(d, raw, target, without);
      if (!next) continue;
      drones.upsert(
        next,
        (fresh: Drone) => clearedPropulsion(fresh, raw, target, without) ?? fresh,
      );
      touched.push(d.id);
    }
    return touched;
  };

  /** Open the strings that were settled only through the alias; returns their ids. */
  const reopen = (raw: string, target: string, without: readonly StoredTaxonomyTerm[]) => {
    const ids: string[] = [];
    for (const c of candidates.list()) {
      if (!reopenedCandidate(c, raw, target, without)) continue;
      candidates.change(c.id, (fresh) => reopenedCandidate(fresh, raw, target, without) ?? fresh);
      ids.push(c.id);
    }
    return ids;
  };

  try {
    if (healing) {
      const cap =
        opts.maxApply ??
        (
          await readLoopCap(
            TAXONOMY_ACTOR,
            ["taxonomy_alias_applied"],
            MAX_TAXONOMY_MAPPINGS_PER_RUN,
            now,
          )
        ).cap;
      const independence = await loadIndependence(documents, now);
      independenceNote = () => independence.note;
      const readUse = async (c: TaxonomyCandidate, against: readonly StoredTaxonomyTerm[]) => {
        const seen = new Map<string, SupportPost>();
        for (const r of await services.verification.postsMentioning(c.rawTerm, POSTS_PER_TERM))
          seen.set(r.id, {
            id: r.id,
            outlet: r.sourceName ?? "",
            text: r.text,
            ...(r.contentHash ? { contentHash: r.contentHash } : {}),
            ...(r.photos?.length ? { photos: r.photos } : {}),
            ...(r.publishedAt ? { publishedAt: r.publishedAt } : {}),
            ...(r.injectionSuspect ? { injectionFlagged: true } : {}),
            ...(r.injectionCleared ? { injectionCleared: true } : {}),
          });
        return termUse(c.rawTerm, c.taxonomy, [...seen.values()], against, independence.ctx);
      };

      // 1. An analyst's undo the ledger has not heard of: the ids the mapping filled are cleared
      // (the page already took the alias out) and the withdrawal is written, as a reversal.
      for (const c of candidates.list()) {
        const auto = c.auto;
        if (!auto?.revokedAt || auto.revokedBy !== "analyst" || auto.recorded) continue;
        const cleared = clearFilled(c.rawTerm, auto.target, terms.terms());
        const reopened = reopen(c.rawTerm, auto.target, terms.terms());
        candidates.change(c.id, (fresh) =>
          fresh.auto ? { ...fresh, auto: { ...fresh.auto, recorded: true } } : fresh,
        );
        report.withdrawn.push(c.id);
        events.push(
          withdrawnEvent(
            c,
            `an analyst undid "${c.rawTerm}" → ${auto.target}; ${cleared.length} entr${cleared.length === 1 ? "y" : "ies"} cleared`,
            "analyst",
            cleared,
            reopened,
          ),
        );
      }

      // A mapping the built-in lexicon has caught up with is the lexicon's from here on. Rechecking
      // it could only write a withdrawal that takes nothing back.
      for (const c of candidates.list()) {
        if (!lexiconCovers(c, terms.terms())) continue;
        terms.change(termId("propulsion", c.auto!.target), (fresh) =>
          withoutAutoAlias(fresh, c.rawTerm),
        );
        candidates.change(c.id, (fresh) =>
          autoMappingInForce(fresh) ? settledByLexicon(fresh) : fresh,
        );
        handedOver.push({ id: c.id, auto: c.auto });
        report.settled.push(c.id);
      }

      // 2. Recheck the mappings in force, first, so a withdrawal is never starved by new mappings.
      for (const c of candidates.list()) {
        if (report.checked >= maxLooks) break;
        if (!autoMappingInForce(c)) continue;
        const last = c.auto?.checkedAt ?? c.auto?.at;
        if (last && now.getTime() - Date.parse(last) < TAXONOMY_RECHECK_MS) continue;
        const target = c.auto!.target;
        // The reports are read as if the alias were not there: the gate asks what they say now.
        const without = termsWithout(terms.terms(), c.rawTerm, target);
        report.checked++;
        const use = await readUse(c, without);
        const verdict = mappingHolds(c, use);
        if (verdict.holds) {
          candidates.change(c.id, (fresh) =>
            fresh.auto
              ? { ...fresh, auto: { ...fresh.auto, checkedAt: at, share: use.share } }
              : fresh,
          );
          continue;
        }
        terms.change(termId("propulsion", target), (fresh) => withoutAutoAlias(fresh, c.rawTerm));
        const cleared = clearFilled(c.rawTerm, target, without);
        const reopened = reopen(c.rawTerm, target, without);
        candidates.change(c.id, (fresh) => withdrawnMapping(fresh, at, verdict.why, "loop"));
        report.withdrawn.push(c.id);
        events.push(
          withdrawnEvent(
            c,
            `"${c.rawTerm}" is no longer mapped to ${target}: ${verdict.why}; ${cleared.length} entr${cleared.length === 1 ? "y" : "ies"} cleared`,
            "loop",
            cleared,
            reopened,
          ),
        );
      }

      // 3. Map what the gate passes, the strings the most outlets use first.
      const open = candidates
        .list()
        .filter(
          (c) =>
            isOpenCandidate(c) &&
            taxonomyGate(c, undefined).blocks.length === 0 &&
            dueForLook(c, now.getTime()) &&
            // The lexicon already files it: step 4 settles it, there is nothing to map.
            !resolveTerm(c.rawTerm, c.taxonomy, withoutLoopAliases(terms.terms())).canonicalId,
        )
        .sort((a, b) => b.occurrences - a.occurrences || b.lastSeen.localeCompare(a.lastSeen));
      for (const c of open) {
        if (report.checked >= maxLooks || report.mapped.length >= cap) break;
        report.checked++;
        const use: TermUse = await readUse(c, terms.terms());
        const gate = taxonomyGate(c, use);
        if (!gate.pass || !gate.target) {
          candidates.change(c.id, (fresh) => ({ ...fresh, checkedAt: at }));
          continue;
        }
        const target = gate.target;
        const id = termId("propulsion", target);
        if (!terms.terms().some((t) => t.id === id)) continue;
        terms.change(id, (fresh) => withAutoAlias(fresh, c.rawTerm));
        const filled: string[] = [];
        for (const d of drones.list()) {
          const next = filledPropulsion(d, c.rawTerm, target, terms.terms());
          if (!next) continue;
          drones.upsert(
            next,
            (fresh: Drone) => filledPropulsion(fresh, c.rawTerm, target, terms.terms()) ?? fresh,
          );
          filled.push(d.id);
        }
        candidates.change(c.id, (fresh) => withAutoMapping(fresh, target, use, at));
        report.mapped.push(c.id);
        events.push({
          action: "taxonomy_alias_applied",
          actor: TAXONOMY_ACTOR,
          actorKind: "system",
          targetCollection: "taxonomy_candidates",
          targetId: c.id,
          category: TAXONOMY_AUTO_CATEGORY,
          before: { rawTerm: c.rawTerm, target: null },
          after: {
            target,
            sources: use.sources[target] ?? 0,
            posts: use.posts,
            share: use.share,
            filledEntries: filled,
            quotes: use.quotes.filter((q) => q.target === target).slice(0, 3),
          },
          reason: `"${c.rawTerm}" is ${target}: ${gate.reasons.join("; ")}; ${filled.length} entr${filled.length === 1 ? "y" : "ies"} filled`,
          reversible: true,
        });
      }
    }

    // 4. Settle what the lexicon now files, and set aside what cannot resolve on its own.
    const reasons: Partial<Record<TaxonomySetAsideReason, number>> = {};
    if (drain) {
      for (const c of candidates.list()) {
        if (!isOpenCandidate(c)) continue;
        // Not through a name the loop added: that was read for its own string, not for this one.
        const resolved = resolveTerm(
          c.rawTerm,
          c.taxonomy,
          withoutLoopAliases(terms.terms()),
        ).canonicalId;
        // An analyst took the string away from that term: the lexicon does not put it back.
        if (resolved && !c.vetoed?.includes(resolved)) {
          candidates.change(c.id, (fresh) =>
            isOpenCandidate(fresh)
              ? { ...fresh, status: "mapped", resolvedCanonicalId: resolved }
              : fresh,
          );
          report.settled.push(c.id);
          continue;
        }
        const reason = setAsideReason(c, now.getTime());
        if (!reason) continue;
        candidates.change(c.id, (fresh) =>
          isOpenCandidate(fresh) ? setAsideCandidate(fresh, reason, at) : fresh,
        );
        reasons[reason] = (reasons[reason] ?? 0) + 1;
        report.setAside.push(c.id);
      }
    }
    if (report.settled.length || report.setAside.length)
      events.push({
        action: "taxonomy_candidates_settled",
        actor: TAXONOMY_ACTOR,
        actorKind: "system",
        targetCollection: "taxonomy_candidates",
        targetId: "taxonomy",
        category: TAXONOMY_AUTO_CATEGORY,
        ...(handedOver.length ? { before: { mappedByLoop: handedOver } } : {}),
        after: { settled: report.settled, setAside: report.setAside, reasons },
        reason: `${report.settled.length} settled by the lexicon, ${report.setAside.length} set aside (${Object.entries(
          reasons,
        )
          .map(([r, n]) => `${n} ${r.replace("_", " ")}`)
          .join(", ")})`,
        reversible: true,
      });

    await Promise.all([terms.flush(), candidates.flush(), drones.flush()]);
    if (independenceNote) report.independence = independenceNote();
    if (failures.length) {
      // A write that did not land must not be told as done: the ledger stays silent on this run.
      report.ran = false;
      report.reason = `${failures.length} write(s) failed: ${failures.slice(0, 3).join("; ")}`;
      return report;
    }
    for (const e of events) await recordAutonomyEvent(e);
    return report;
  } finally {
    offs.forEach((off) => off());
  }
}

/** Attempts at one document before a withdrawal gives up on a conflict. */
const WITHDRAW_ATTEMPTS = 5;

/**
 * Take one mapping in force back, for the nightly breaker (identity/invariants.server.ts) when the
 * loop's own reversal rate pauses it: the same withdrawal as the loop's recheck - the alias out of
 * the term, the propulsion ids only that alias gave cleared, the candidate marked withdrawn - and
 * the same ledger event kind, which marks the applied event reversed. False when the mapping is no
 * longer in force. `save` writes a catalogue entry through the caller's own rows, so the breaker's
 * view of the catalogue stays one.
 *
 * The term goes first, and each document is reloaded and the change reapplied on a conflict, as
 * the loop's own writes do: a candidate marked withdrawn while its alias stayed in the term would
 * keep filing the string with nothing left that looks at it again. A term that still cannot be
 * written leaves the candidate in force and returns false, so the breaker counts it as skipped
 * and the next run tries again.
 */
export async function withdrawTaxonomyMapping(
  documents: ServerDocumentStore,
  drones: readonly Drone[],
  save: (doc: Drone) => Promise<boolean>,
  candidateId: string,
  reason: string,
  at: string,
  actor: string,
): Promise<boolean> {
  /** Load, change and write one document, again from a fresh load when another writer moved it. */
  const change = async <C extends "taxonomies" | "taxonomy_candidates">(
    collection: C,
    id: string,
    f: (doc: CollectionMap[C]) => CollectionMap[C] | null,
  ): Promise<"written" | "unchanged" | "gone"> => {
    for (let attempt = 0; attempt < WITHDRAW_ATTEMPTS; attempt++) {
      const [row] = await documents.loadByIds(collection, [id]);
      if (!row) return "gone";
      const next = f(row.doc);
      if (next === null) return "gone";
      if (next === row.doc) return "unchanged";
      try {
        await documents.put(collection, next, row.rev);
        return "written";
      } catch (e) {
        if (!(e instanceof DocumentConflictError)) throw e;
      }
    }
    throw new Error(`${collection}/${id} kept changing under the withdrawal`);
  };

  const [candidate] = await documents.loadByIds("taxonomy_candidates", [candidateId]);
  const c = candidate?.doc;
  if (!c || !autoMappingInForce(c)) return false;
  const stored = ((await documents.load("taxonomies")) ?? []).map((r) => r.doc);
  // Nothing to take back: the lexicon files it there anyway, and the loop's next run hands it over.
  if (lexiconCovers(c, lexiconOf(stored))) return false;
  const target = c.auto!.target;
  const rawTerm = c.rawTerm;
  try {
    await change("taxonomies", termId("propulsion", target), (t) => withoutAutoAlias(t, rawTerm));
  } catch (e) {
    console.error(`[taxonomy] could not withdraw "${rawTerm}"; it stays in force`, e);
    return false;
  }
  const marked = await change("taxonomy_candidates", candidateId, (fresh) =>
    autoMappingInForce(fresh) && fresh.auto!.target === target
      ? withdrawnMapping(fresh, at, reason, "loop")
      : null,
  );
  if (marked !== "written") return false;
  const without = termsWithout(
    lexiconOf(((await documents.load("taxonomies")) ?? []).map((r) => r.doc)),
    rawTerm,
    target,
  );
  const cleared: string[] = [];
  for (const d of drones) {
    const next = clearedPropulsion(d, rawTerm, target, without);
    if (next && (await save(next))) cleared.push(d.id);
  }
  const reopened: string[] = [];
  for (const { doc } of (await documents.load("taxonomy_candidates")) ?? []) {
    if (!reopenedCandidate(doc, rawTerm, target, without)) continue;
    // The mapping is already withdrawn: one string that cannot be opened must not cost its ledger row.
    try {
      const done = await change("taxonomy_candidates", doc.id, (fresh) =>
        reopenedCandidate(fresh, rawTerm, target, without),
      );
      if (done === "written") reopened.push(doc.id);
    } catch (e) {
      console.error(`[taxonomy] could not open "${doc.rawTerm}" again; it stays settled`, e);
    }
  }
  await recordAutonomyEvent(
    withdrawnEvent(
      c,
      `${reason} ("${rawTerm}" is no longer mapped to ${target}; ${cleared.length} entr${cleared.length === 1 ? "y" : "ies"} cleared)`,
      "loop",
      cleared,
      reopened,
      actor,
    ),
  );
  return true;
}
