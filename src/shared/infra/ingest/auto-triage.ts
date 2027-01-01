import type { Candidate, Drone, DroneReference } from "@/entities/drone/types";
import { phoneticKey } from "@/entities/drone/name-key";
import type { CatalogDecision } from "@/shared/infra/ingest/ingest-reports";
import { ProviderOutageError, type Adjudicator } from "@/shared/contracts/ai";
import { mergeInto, promote, type PipelineDeps } from "./pipeline";
import { otherMediumThan } from "./pipeline-triage";
import {
  AGE_OUT_BELOW,
  AGE_OUT_MS,
  CORROBORATING_OUTLETS,
  CORROBORATION_EVIDENCE,
  CORROBORATION_MIN_CONFIDENCE,
  corroborated,
  corroborationGroups,
  nameMatchOf,
  newNameBlock,
  outletsOf,
  ownNameIndex,
  queueStandings,
  suppressedNameKeys,
  type PhotoLookup,
  type PostState,
} from "@/entities/drone/queue-standing";
import { missingSystemNamed, type MissingSystem } from "@/entities/drone/recall";
import { canonicalIdOf, catalogueOf } from "@/shared/infra/catalog-view";

/**
 * Works the Queue so it does not need a person on it every day. Rules, run after each auto-sync,
 * in this order:
 *
 * 1. ADJUDICATION. A candidate the pipeline matched to a catalog entry with middling confidence is
 *    put to the deep model once, as a yes/no question about that one entry: merged on a confident
 *    yes, released as a new name on a confident no (so rule 2 can pick it up), left otherwise.
 *    With the drain on, a match that model could not settle is put once to a model of another
 *    family, and a match whose entry no longer exists is released as a new name.
 * 2. CORROBORATION. A new system name the AI reported from two or more independent outlets is
 *    promoted (or merged, if the catalog meanwhile has it). A reading rule 1 refused as the entry
 *    of that name takes no part: the name is all this rule looks at. Where one post of the group calls
 *    the name a craft of another medium than the entry that has it, rule 1 decides instead.
 *    Repetition across sources is better evidence than one model's confidence, which is what the
 *    single-post promote gate relies on.
 *    Outlets count by their measured precision (outlet-record.ts): a pair of outlets with a real
 *    track record carries the evidence bar, while two feeds that only ever repost fall below it.
 *    With the drain on, a name an independent reference lists as missing from the catalogue is
 *    corroborated by that reference, and a name set aside as uncorroborated counts again.
 * 3. HAND-BACK. With the drain on, the post of a candidate no model reviewed is handed back for
 *    analysis, once.
 * 4. AGE-OUT. What the standing says cannot resolve, or has waited long enough, is discarded:
 *    queue-standing.ts decides which and when; this file only acts on it.
 *
 * Everything it resolves is marked `resolvedBy: "auto"`, so it never counts as an analyst's
 * rejection and never blocks a name for good.
 */

export {
  AGE_OUT_BELOW,
  AGE_OUT_MS,
  CORROBORATING_OUTLETS,
  CORROBORATION_EVIDENCE,
  CORROBORATION_MIN_CONFIDENCE,
};
/** The deep model's answer must be at least this confident to act on. */
export const ADJUDICATION_CONFIDENCE = 0.8;
/**
 * The version of the question the models are asked. Raise it when the question changes: a pending
 * reading an earlier one refused is then asked again, once, with what the run's cap leaves over.
 * 2: "is this name that system", where 1 also refused a system the post only mentions.
 */
export const ADJUDICATION_VERSION = 2;
/**
 * Adjudications per run (and, separately, second askings), so triage cannot eat the extraction
 * budget. The sync runs every 15 minutes, so 10 is up to 960 a day: a backlog of a few hundred
 * matches clears in a day, and the call is not what holds one back (a run that stops on a provider
 * outage, or a cooldown, is). Kept.
 */
export const MAX_ADJUDICATIONS = 10;
/** Posts handed back for analysis per run, like the stale-post re-analysis batch. */
export const MAX_HAND_BACKS = 25;
/**
 * Reference promotions per run. One makes a catalogue entry on one outlet's report, so they arrive
 * at a pace a person can follow in the ledger; the rest wait for the next run.
 */
export const MAX_REFERENCE_PROMOTIONS = 5;

export interface TriageReport {
  corroborated: number;
  adjudicatedMerged: number;
  adjudicatedReleased: number;
  /** Discarded by age, all reasons. */
  agedOut: number;
  /** The same, by reason (`Candidate.agedOut`). */
  agedOutBy: Record<NonNullable<Candidate["agedOut"]>["reason"], number>;
  /** Second asking of a match the first model could not settle. */
  secondMerged: number;
  secondReleased: number;
  /** Matches released as new names because the entry they pointed at is gone. */
  danglingReleased: number;
  /** New names promoted or merged on a reference's word. */
  referencePromoted: number;
  /** Reference matches left for the next run by the per-run cap. */
  referenceDeferred: number;
  /** New names matched to the entry that now has them as its own name, for adjudication. */
  nameMatched: number;
  /** Posts handed back for analysis because no model reviewed their candidate. */
  handedBack: number;
  /** Why the second asking did not run, when it did not. */
  secondSkipped?: string;
  /** The merges and promotions triage made, for the ledger. */
  decisions?: CatalogDecision[];
  /** Why adjudication stopped early, when it did. */
  stopReason?: string;
}

/** One line for the sync's log and job line; empty when triage resolved nothing. */
export function triageSummary(t: TriageReport): string {
  const parts: string[] = [];
  const add = (n: number, what: string) => {
    if (n) parts.push(`${n} ${what}`);
  };
  add(t.corroborated, "corroborated");
  add(t.referencePromoted, "promoted on a reference");
  add(t.referenceDeferred, "reference promotions left for the next run");
  add(t.nameMatched, "matched by name to a catalogue entry");
  add(t.adjudicatedMerged, "merged by adjudication");
  add(t.adjudicatedReleased, "released by adjudication");
  add(t.secondMerged, "merged by a second model");
  add(t.secondReleased, "released by a second model");
  add(t.danglingReleased, "released (entry gone)");
  add(t.handedBack, "posts handed back");
  const by = t.agedOutBy;
  add(by.low_confidence, "aged out (low confidence)");
  add(by.not_a_system, "aged out (not a system name)");
  add(by.uncorroborated, "set aside (uncorroborated)");
  add(by.unsettled, "aged out (unsettled)");
  add(by.unreviewed, "aged out (unreviewed)");
  if (!parts.length && !t.stopReason && !t.secondSkipped) return "";
  const notes = [
    ...(t.stopReason ? [`adjudication stopped: ${t.stopReason}`] : []),
    ...(t.secondSkipped ? [`no second asking: ${t.secondSkipped}`] : []),
  ];
  return `triage: ${parts.join(", ") || "nothing resolved"}${notes.length ? ` (${notes.join("; ")})` : ""}`;
}

/** Matched and never asked about. A weak match is not asked at all; it ages out. */
const awaitsAdjudication = (c: Candidate): boolean =>
  !!c.extraction.matchId &&
  !c.adjudicatedAt &&
  c.extraction.confidence >= CORROBORATION_MIN_CONFIDENCE;

/** Released as a new name by the answer to an earlier version of the question, not by a person. */
const refusedByEarlierQuestion = (c: Candidate): boolean =>
  !!c.adjudicatedAt &&
  !c.extraction.matchId &&
  c.refusedBy !== "analyst" &&
  (c.adjudicationVersion ?? 1) < ADJUDICATION_VERSION;

/**
 * The reading as it is merged when the model said some of its figures are about something else:
 * those stay on the stored candidate and do not enter the entry. What is left meets the same
 * verifier as before.
 */
function withoutFigures(
  c: Candidate,
  other: readonly number[] | undefined,
  who: string,
): Candidate {
  if (!other?.length) return c;
  const left = other.map((i) => c.extraction.specs[i]!).map((s) => `${s.label} ${s.value}`);
  const note = `${who}: ${other.length} of ${c.extraction.specs.length} figures left out as not about it (${left.join(", ")})`;
  return {
    ...c,
    extraction: {
      ...c.extraction,
      specs: c.extraction.specs.filter((_, i) => !other.includes(i)),
      rationale: c.extraction.rationale ? `${c.extraction.rationale} · ${note}` : note,
    },
  };
}

const NO_NAMES: ReadonlySet<string> = new Set();

/** What autoTriage may do to the posts behind candidates; the caller owns the storage. */
export interface TriagePosts {
  state(dispatchId: string): PostState | undefined;
  /** Queue the post to be analysed again. Left out when no model is available to read it. */
  handBack?(dispatchId: string, at: string): void;
}

export async function autoTriage(
  d: Pick<PipelineDeps, "drones" | "candidates" | "taxonomies" | "held">,
  opts: {
    now?: number;
    adjudicate?: Adjudicator;
    maxAdjudications?: number;
    /** Outlet precision by phonetic key, from the dispatch archive (see outlet-record.ts). */
    outletWeights?: ReadonlyMap<string, number>;
    /** The `queue_drain` switch, read by the caller. Absent or false: the rules before it. */
    drain?: boolean;
    /** A model of another family, for the match the first one could not settle. */
    adjudicateSecond?: Adjudicator;
    /** Set when no second family is configured at all: an unsettled match then ages out. */
    secondUnavailable?: string;
    /** The reference systems the catalogue lacks (recall report), for reference corroboration. */
    reference?: readonly MissingSystem[];
    posts?: TriagePosts;
    maxHandBacks?: number;
  } = {},
): Promise<TriageReport> {
  const now = opts.now ?? Date.now();
  const at = new Date(now).toISOString();
  const drain = opts.drain === true;
  const report: TriageReport = {
    corroborated: 0,
    adjudicatedMerged: 0,
    adjudicatedReleased: 0,
    agedOut: 0,
    agedOutBy: {
      low_confidence: 0,
      not_a_system: 0,
      uncorroborated: 0,
      unsettled: 0,
      unreviewed: 0,
    },
    secondMerged: 0,
    secondReleased: 0,
    danglingReleased: 0,
    referencePromoted: 0,
    referenceDeferred: 0,
    nameMatched: 0,
    handedBack: 0,
    decisions: [],
  };
  if (drain && !opts.adjudicateSecond && opts.secondUnavailable)
    report.secondSkipped = opts.secondUnavailable;
  // Two outlets that repost one photo are one witness for a new name (queue-standing.ts).
  const photosOf: PhotoLookup | undefined = opts.posts
    ? (c) => {
        const s = c.dispatchId ? opts.posts!.state(c.dispatchId) : undefined;
        return s?.photos?.length ? { photos: s.photos, publishedAt: s.publishedAt } : undefined;
      }
    : undefined;
  const pending = () => d.candidates.list().filter((c) => c.status === "pending");
  const resolveAuto = (c: Candidate) => d.candidates.update(c.id, { resolvedBy: "auto" });
  const targetOf = (c: Candidate) => {
    const id = canonicalIdOf(d.drones, c.extraction.matchId!);
    return catalogueOf(d.drones).find((x) => x.id === id);
  };

  /** Takes the match off and says why, so the name is read as a new one from now on. */
  const release = (c: Candidate, note: string, mark: Partial<Candidate>) => {
    const { matchId, ...extraction } = c.extraction;
    const key = phoneticKey(extraction.name ?? "");
    d.candidates.update(c.id, {
      ...mark,
      extraction: {
        ...extraction,
        // Its own mention among the post's systems too, or it is linked to that entry on promotion.
        ...(extraction.systems
          ? {
              systems: extraction.systems.map((s) => {
                if (s.matchId !== matchId || phoneticKey(s.name) !== key) return s;
                const { matchId: _dropped, ...mention } = s;
                void _dropped;
                return mention;
              }),
            }
          : {}),
        rationale: extraction.rationale ? `${extraction.rationale} · ${note}` : note,
      },
    });
  };

  /**
   * One asking of one model about one match. Returns "stop" on a provider outage, which would
   * fail every remaining call too.
   */
  const ask = async (
    c: Candidate,
    target: Drone,
    adjudicate: Adjudicator,
    marker: "adjudicatedAt" | "adjudicatedSecondAt",
    who: string,
    count: {
      merged: "adjudicatedMerged" | "secondMerged";
      released: "adjudicatedReleased" | "secondReleased";
    },
  ): Promise<"stop" | undefined> => {
    const asked = { [marker]: at, adjudicationVersion: ADJUDICATION_VERSION };
    let verdict: Awaited<ReturnType<Adjudicator>>;
    try {
      verdict = await adjudicate(c, target);
    } catch (e) {
      if (e instanceof ProviderOutageError) {
        report.stopReason = e.message;
        return "stop";
      }
      d.candidates.update(c.id, asked);
      return undefined;
    }
    if (verdict.confidence >= ADJUDICATION_CONFIDENCE && verdict.same) {
      const added = mergeInto(withoutFigures(c, verdict.otherFigures, who), target.id, d);
      d.candidates.update(c.id, { resolvedBy: "auto", ...asked });
      report.decisions!.push({
        kind: "merged",
        by: "triage:adjudication",
        droneId: target.id,
        droneName: target.name,
        candidateId: c.id,
        ...(c.dispatchId ? { dispatchId: c.dispatchId } : {}),
        ...(added ? { readings: [{ candidateId: c.id, added }] } : {}),
        confidence: verdict.confidence,
        source: c.source,
      });
      report[count.merged]++;
    } else if (verdict.confidence >= ADJUDICATION_CONFIDENCE && !verdict.same) {
      const key = phoneticKey(c.extraction.name ?? "");
      const namesake = [target.name, target.cyrillic ?? "", ...target.aliases].some(
        (n) => phoneticKey(n) === key,
      );
      release(c, `${who}: not ${target.name}${verdict.reason ? ` (${verdict.reason})` : ""}`, {
        ...asked,
        // A person's refusal of another entry is not replaced: re-readings of the post look it up.
        ...(namesake && !c.refusedBy ? { refusedEntryId: target.id } : {}),
      });
      report[count.released]++;
    } else {
      d.candidates.update(c.id, asked);
    }
    return undefined;
  };

  const grouped = () => {
    const all = d.candidates.list();
    return corroborationGroups(all, suppressedNameKeys(all, d.drones.list()), drain);
  };

  // A new name that is now an entry's own name goes to the deep model as a match ("is this that
  // entry?"), not into the catalogue by rule. Names corroboration will merge anyway are left to it.
  // The match is made once: a name the model releases is not matched again.
  if (drain) {
    const all = d.candidates.list();
    const suppressed = suppressedNameKeys(all, d.drones.list());
    const corroboratedIds = new Set<string>();
    for (const group of corroborationGroups(all, suppressed, true).values())
      if (corroborated(group, opts.outletWeights, photosOf))
        for (const c of group) corroboratedIds.add(c.id);
    const index = ownNameIndex(catalogueOf(d.drones));
    const discardedByAnalyst = new Set(
      all.flatMap((c) =>
        c.status === "discarded" && c.resolvedBy === "analyst" && c.extraction.name
          ? [phoneticKey(c.extraction.name)]
          : [],
      ),
    );
    // Refusals of an earlier question only get the calls the readings already waiting leave over.
    let spare =
      (opts.maxAdjudications ?? MAX_ADJUDICATIONS) - pending().filter(awaitsAdjudication).length;
    for (const c of pending()) {
      if (corroboratedIds.has(c.id)) continue;
      const again = refusedByEarlierQuestion(c);
      const block = newNameBlock(c, suppressed);
      // Refusals age out, and three outlets' worth of them made a name a learned negative although
      // it is an entry's own. That does not keep the entry's reading from being asked again; an
      // analyst's discard of the name does.
      const learnedOnly =
        block === "suppressed" &&
        !discardedByAnalyst.has(phoneticKey(c.extraction.name!)) &&
        !newNameBlock(c, NO_NAMES);
      if (block && !(again && learnedOnly)) continue;
      const { nameMatchedAt: _earlier, ...unmatched } = c;
      void _earlier;
      const entry = nameMatchOf(again ? unmatched : c, index);
      if (!entry) continue;
      // Refused as this very entry: only a new question asks again.
      if (!again && c.refusedEntryId && canonicalIdOf(d.drones, c.refusedEntryId) === entry.id)
        continue;
      if (again && spare-- <= 0) continue;
      const note = `matched by name to ${entry.name} after the entry appeared`;
      d.candidates.update(c.id, {
        // A patch is merged, so an undefined value clears the earlier asking.
        ...(again
          ? ({
              adjudicatedAt: undefined,
              adjudicatedSecondAt: undefined,
              refusedEntryId: undefined,
            } as unknown as object)
          : {}),
        nameMatchedAt: at,
        extraction: {
          ...c.extraction,
          matchId: entry.id,
          rationale: c.extraction.rationale ? `${c.extraction.rationale} · ${note}` : note,
        },
      });
      report.nameMatched++;
    }
  }

  // A match whose entry is gone can never be adjudicated, and the first ten of them would sit at
  // the head of the adjudication list for good. Released as a new name instead.
  if (drain) {
    for (const c of pending()) {
      if (!c.extraction.matchId || targetOf(c)) continue;
      release(c, "matched entry no longer exists", { adjudicatedAt: at });
      report.danglingReleased++;
    }
  }

  // 1 runs before 2 so that a candidate the model releases as "not that entry" can be
  // corroborated in the same pass.
  if (opts.adjudicate) {
    const max = opts.maxAdjudications ?? MAX_ADJUDICATIONS;
    const borderline = pending().filter(awaitsAdjudication).slice(0, max);
    for (const c of borderline) {
      const target = targetOf(c);
      if (!target) continue;
      const stop = await ask(c, target, opts.adjudicate, "adjudicatedAt", "deep model", {
        merged: "adjudicatedMerged",
        released: "adjudicatedReleased",
      });
      if (stop) break;
    }
  }
  // Asked once more, by a model of another family, with the same bar. Only the matches still
  // matched: the ones the first model settled are merged or released by now.
  if (drain && opts.adjudicateSecond && !report.stopReason) {
    const max = opts.maxAdjudications ?? MAX_ADJUDICATIONS;
    const unsettled = pending()
      .filter(
        (c) =>
          !!c.extraction.matchId &&
          !!c.adjudicatedAt &&
          !c.adjudicatedSecondAt &&
          c.extraction.confidence >= CORROBORATION_MIN_CONFIDENCE,
      )
      .slice(0, max);
    for (const c of unsettled) {
      const target = targetOf(c);
      if (!target) continue;
      const stop = await ask(
        c,
        target,
        opts.adjudicateSecond,
        "adjudicatedSecondAt",
        "second model",
        {
          merged: "secondMerged",
          released: "secondReleased",
        },
      );
      if (stop) break;
    }
  }

  /**
   * A group of reports of one new name, resolved: promoted, or merged into the entry the catalogue
   * has by then. A set-aside member goes the same way as a pending one.
   */
  const resolveGroup = (
    key: string,
    group: Candidate[],
    by: "triage:corroboration" | "triage:reference",
    reference?: MissingSystem,
  ) => {
    const outlets = outletsOf(group);
    // The catalog may have gained the system since these were queued: merge rather than duplicate.
    const existing = catalogueOf(d.drones).find((x) =>
      [x.name, x.cyrillic ?? "", ...x.aliases].some((n) => phoneticKey(n) === key),
    );
    // The name is all these reports share. Where one of them is about another craft, neither the
    // name nor the number of outlets says which are the entry's: each is asked about on its own.
    const doubt =
      existing && group.map((c) => otherMediumThan(d, existing.id, c.raw)).find((why) => why);
    if (doubt) {
      for (const c of group) {
        d.candidates.update(c.id, {
          // One set aside for want of a second report has it now. A patch is merged, so an
          // undefined value clears.
          status: "pending",
          ...({
            resolvedBy: undefined,
            agedOut: undefined,
            adjudicatedAt: undefined,
            adjudicatedSecondAt: undefined,
          } as unknown as object),
          nameMatchedAt: at,
          extraction: {
            ...c.extraction,
            matchId: existing.id,
            rationale: c.extraction.rationale ? `${c.extraction.rationale} · ${doubt}` : doubt,
          },
        });
        report.nameMatched++;
      }
      return;
    }
    const best = [...group].sort((a, b) => b.extraction.confidence - a.extraction.confidence)[0]!;
    const targetId = existing?.id ?? promote(best, d).id;
    const readings: NonNullable<CatalogDecision["readings"]> = [];
    for (const c of group) {
      if (!existing && c.id === best.id) {
        resolveAuto(c);
        continue;
      }
      const added = mergeInto(c, targetId, d);
      if (added) readings.push({ candidateId: c.id, added });
      resolveAuto(c);
    }
    const target = d.drones.get(targetId);
    if (reference && !existing && target) {
      const ref: DroneReference = {
        wikidataId: reference.qid,
        alsoIds: [],
        lang: "en",
        title: reference.name,
        revisionId: 0,
        url: `https://www.wikidata.org/wiki/${reference.qid}`,
        license: "CC BY-SA 4.0",
        importedAt: at,
      };
      d.drones.upsert({ ...target, reference: ref });
    }
    if (by === "triage:reference") report.referencePromoted++;
    else report.corroborated++;
    report.decisions!.push({
      kind: existing ? "merged" : "promoted",
      by,
      droneId: targetId,
      droneName: target?.name ?? best.extraction.name ?? targetId,
      candidateId: best.id,
      candidateIds: group.map((c) => c.id),
      ...(existing ? { readings } : {}),
      confidence: best.extraction.confidence,
      source: [...outlets, ...(reference ? [`reference ${reference.qid}`] : [])].join(", "),
    });
  };

  // 2. Corroboration.
  for (const [key, group] of grouped()) {
    if (corroborated(group, opts.outletWeights, photosOf))
      resolveGroup(key, group, "triage:corroboration");
  }
  // A reference the system did not build is a second witness: one outlet reporting a name the
  // reference lists as missing is enough. The same gates apply (a model reviewed it, confident,
  // not an organisation, not a learned negative), and never a numbered sibling.
  if (drain && opts.reference?.length) {
    for (const [key, group] of grouped()) {
      const best = [...group].sort((a, b) => b.extraction.confidence - a.extraction.confidence)[0]!;
      const missing = missingSystemNamed(best.extraction.name!, opts.reference);
      if (!missing) continue;
      if (report.referencePromoted >= MAX_REFERENCE_PROMOTIONS) report.referenceDeferred++;
      else resolveGroup(key, group, "triage:reference", missing);
    }
  }

  // 3 and 4 read the standings of what is still pending.
  const standings = queueStandings({
    candidates: d.candidates.list(),
    drones: d.drones.list(),
    now,
    outletWeights: opts.outletWeights,
    posts: opts.posts ? (id) => opts.posts!.state(id) : undefined,
    photosOf,
    secondReader: opts.secondUnavailable ? false : opts.adjudicateSecond ? true : undefined,
    drain,
  });

  // 3. Hand-back: a post nobody read with a model goes back for analysis, once.
  if (drain && opts.posts?.handBack) {
    const max = opts.maxHandBacks ?? MAX_HAND_BACKS;
    const seen = new Set<string>();
    for (const c of pending()) {
      if (report.handedBack >= max) break;
      if (standings.get(c.id)?.standing !== "unreviewed" || !c.dispatchId) continue;
      if (seen.has(c.dispatchId) || c.reanalysisRequestedAt) continue;
      seen.add(c.dispatchId);
      const post = opts.posts.state(c.dispatchId);
      if (!post?.hasText || post.handedBack || post.queued) continue;
      opts.posts.handBack(c.dispatchId, at);
      d.candidates.update(c.id, { reanalysisRequestedAt: at });
      report.handedBack++;
    }
  }

  // 4. Age-out.
  for (const c of pending()) {
    const out = standings.get(c.id)?.ageOut;
    if (!out || now < out.due) continue;
    d.candidates.update(c.id, {
      status: "discarded",
      resolvedBy: "auto",
      agedOut: { at, reason: out.reason },
    });
    report.agedOut++;
    report.agedOutBy[out.reason]++;
  }
  return report;
}
