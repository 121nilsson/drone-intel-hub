import { sharePhoto, withinPhotoWindow } from "@/entities/media/phash";
import { evidenceFrom, NEUTRAL_WEIGHT, outletKey } from "@/entities/source/outlet-record";
import { isProductionStandard } from "./alias-policy";
import { designationRelation } from "./designation";
import { canonicalId, catalogueView, retiredInForce } from "./identity-group";
import { numeralKey, phoneticKey, trailingNumeral } from "./name-key";
import type { SettledFacts } from "./settled-facts";
import type { Candidate, Drone, Extraction, ExtractionMetadata, NameOf } from "./types";

/**
 * Why a pending candidate is still in the triage queue, and what resolves it. The queue's rules
 * live here once: `autoTriage` acts on the standings this module returns and the Queue page shows
 * them, so what the page says and what the sync does cannot drift apart.
 *
 * A standing is a fact about one candidate and its context (the other candidates, the catalogue,
 * the clock). It is never a verdict on the report: nothing here reads a model's say-so.
 */

export const DAY_MS = 86_400_000;
/** A candidate that cannot resolve (no usable name) or is weak is discarded at this age. */
export const AGE_OUT_MS = 7 * DAY_MS;
/** A candidate that could still be backed by a later report waits this long first. */
export const LONG_AGE_OUT_MS = 30 * DAY_MS;
/** Below this, an uncorroborated candidate is discarded once it is AGE_OUT_MS old. */
export const AGE_OUT_BELOW = 0.5;
/** Each report counted towards corroboration must be at least this confident. */
export const CORROBORATION_MIN_CONFIDENCE = 0.5;
export const CORROBORATING_OUTLETS = 2;
/**
 * Weighted evidence a corroborated name needs, on top of the distinct-outlet minimum. Outlets
 * weigh 0.5–1.5 by measured precision (NEUTRAL_WEIGHT = 1 when their record is unknown), so two
 * repost-only outlets (1.0) fall below this bar and two proven ones (up to 3.0) clear it.
 */
export const CORROBORATION_EVIDENCE = 2;

/**
 * As much of a candidate as the rules below read. The browser's Queue holds the pending candidates
 * whole and the settled ones only like this (settled-facts.ts).
 */
export type QueuedCandidate = Pick<
  Candidate,
  | "id"
  | "status"
  | "source"
  | "resolvedBy"
  | "agedOut"
  | "restoredAt"
  | "dispatchId"
  | "publishedAt"
  | "refusedEntryId"
> & {
  extraction: Pick<Extraction, "name" | "matchId" | "confidence"> & {
    metadata?: Pick<ExtractionMetadata, "engine">;
  };
};

/** Reviewed by a model: a heuristic-only result has not had its identity checked. */
export function aiReviewed(c: QueuedCandidate): boolean {
  const engine = c.extraction.metadata?.engine;
  return engine === "ai" || engine === "combined";
}

/**
 * Words that name an organisation, a unit or an outlet rather than a piece of equipment. A model
 * that misreads a report ("operators of the unmanned systems battalion destroyed a convoy") is
 * often confident about it, so confidence alone cannot keep these out of the catalog.
 */
export const ORGANISATION =
  /\b(?:brigades?|battalions?|regiments?|divisions?|corps|command|forces|army|navy|air force|guards?|troops|grouping|agency|news|ministry|department|directorate|company|corporation|inc|ltd|llc|gmbh|jsc|holding|institute|university|bureau|paratroopers)\b|бригад|батальйон|батальон|полк|дивізі|дивизи|корпус|командуван|командован|угруповання|группировк|агентств|міністерств|министерств/iu;

/**
 * True when a name should not be promoted into the catalog without an analyst: it reads as an
 * organisation, it is the outlet the report came from ("Ukrinform" from "Ukrinform (War)"), or it is a
 * production standard alone: "Block 5" became an entry on 2026-12-16 and had to be merged into the Reaper it is of.
 * Only auto-promotion is gated; the candidate still goes to the Queue for review.
 */
export function notASystemName(name: string, source: string): boolean {
  if (ORGANISATION.test(name) || isProductionStandard(name)) return true;
  const key = phoneticKey(name);
  const outlet = phoneticKey(source.split(" · ")[0]!.replace(/\(.*?\)/g, ""));
  // Short keys would match by accident ("UA" inside "Ukrainska Pravda").
  if (key.length < 4 || outlet.length < 4) return false;
  return outlet.includes(key) || key.includes(outlet);
}

/**
 * Names the system has learned not to promote automatically. Two paths in:
 *
 * - an analyst discarded the name once — their word is final, as it has always been;
 * - the pipeline discarded it itself from LEARNED_NEGATIVE_REPEATS different outlets, which is a
 *   false-positive pattern repeating, not three coincidences.
 *
 * An age-out that only says nobody backed the report in time (`agedOut.reason` uncorroborated,
 * unsettled, unreviewed) is not a discard of the name: three outlets each reporting a real system
 * a month apart is the opposite of a false-positive pattern. Only automatic paths consult this;
 * the Queue page can still promote any name by hand.
 */
export const LEARNED_NEGATIVE_REPEATS = 3;

const NOT_A_JUDGEMENT = new Set<string>(["uncorroborated", "unsettled", "unreviewed"]);

export function learnedNegativeKeys(candidates: readonly QueuedCandidate[]): Set<string> {
  const suppressed = new Set<string>();
  const autoDiscards = new Map<string, Set<string>>();
  for (const c of candidates) {
    if (c.status !== "discarded") continue;
    const name = c.extraction.name;
    if (!name) continue;
    const key = phoneticKey(name);
    if (!key) continue;
    if (c.resolvedBy === "analyst") {
      suppressed.add(key);
      continue;
    }
    if (c.agedOut && NOT_A_JUDGEMENT.has(c.agedOut.reason)) continue;
    const outlets = autoDiscards.get(key) ?? new Set<string>();
    outlets.add(outletKey(c.source));
    autoDiscards.set(key, outlets);
  }
  for (const [key, outlets] of autoDiscards)
    if (outlets.size >= LEARNED_NEGATIVE_REPEATS) suppressed.add(key);
  return suppressed;
}

/**
 * The phonetic keys of the names of entries the system retired (entities/drone/entry-retirement.ts).
 * A report using one is not a new system: it stays out of the catalogue the way a learned negative
 * does, so retiring an entry does not let the next report promote a twin.
 */
export function retiredNameKeys(drones: readonly Drone[]): Set<string> {
  const keys = new Set<string>();
  for (const d of drones) {
    if (!retiredInForce(d)) continue;
    for (const name of [d.name, d.cyrillic]) {
      const key = name ? phoneticKey(name) : "";
      if (key.length >= 3) keys.add(key);
    }
  }
  return keys;
}

/** Every name kept out of automatic promotion: the learned negatives and the retired entries' names. */
export function suppressedNameKeys(
  candidates: readonly QueuedCandidate[],
  drones: readonly Drone[],
): Set<string> {
  const keys = learnedNegativeKeys(candidates);
  for (const key of retiredNameKeys(drones)) keys.add(key);
  return keys;
}

/** What keeps a new name (one with no catalogue match) out of corroboration. */
export type NewNameBlock =
  "no_name" | "not_a_system" | "unusable_name" | "suppressed" | "low_confidence" | "unreviewed";

/** Undefined when the candidate may take part in corroboration. Applies to unmatched ones only. */
export function newNameBlock(
  c: QueuedCandidate,
  suppressed: ReadonlySet<string>,
): NewNameBlock | undefined {
  const name = c.extraction.name?.trim();
  if (!name) return "no_name";
  if (notASystemName(name, c.source)) return "not_a_system";
  const key = phoneticKey(name);
  if (key.length < 3) return "unusable_name";
  if (suppressed.has(key)) return "suppressed";
  if (c.extraction.confidence < CORROBORATION_MIN_CONFIDENCE) return "low_confidence";
  if (!aiReviewed(c)) return "unreviewed";
  return undefined;
}

/**
 * An automatic age-out of a new name nobody corroborated. It is kept in play: when a second
 * independent outlet reports the name later, corroboration counts it with the pending ones.
 */
export const isRevivable = (c: QueuedCandidate): boolean =>
  c.status === "discarded" && c.resolvedBy === "auto" && c.agedOut?.reason === "uncorroborated";

/** The candidates at hand and the revivable ones beside them. One at hand is newer than its fact. */
export function withRevivable(
  candidates: readonly QueuedCandidate[],
  settled: Pick<SettledFacts, "revivable"> | null | undefined,
): readonly QueuedCandidate[] {
  if (!settled?.revivable.length) return candidates;
  const held = new Set(candidates.map((c) => c.id));
  return [...candidates, ...settled.revivable.filter((c) => !held.has(c.id))];
}

/**
 * New names that may be corroborated, grouped by phonetic key: the pending candidates and the
 * revivable ones, but not one a model refused as the entry of that name (`refusedEntryId`). A group with no pending member is left out: the same evidence already failed.
 */
export function corroborationGroups<C extends QueuedCandidate>(
  all: readonly C[],
  suppressed: ReadonlySet<string>,
  revive = true,
): Map<string, C[]> {
  const groups = new Map<string, C[]>();
  for (const c of all) {
    if (c.status !== "pending" && !(revive && isRevivable(c))) continue;
    if (c.extraction.matchId || c.refusedEntryId || newNameBlock(c, suppressed)) continue;
    const key = phoneticKey(c.extraction.name!.trim());
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  for (const [key, group] of groups)
    if (!group.some((c) => c.status === "pending")) groups.delete(key);
  return groups;
}

/** The photos of a candidate's post and when it was published, where the post is known. */
export type PhotoLookup = (
  c: QueuedCandidate,
) => { photos: readonly string[]; publishedAt?: string | undefined } | undefined;

/**
 * The outlets that count. With a photo lookup, outlets whose candidates share a photo inside the
 * window are one witness (two channels reposting one picture with a short caption), and the
 * strongest of them by weight stands for the rest. Without it, every outlet counts as before.
 */
export function outletsOf(
  group: readonly QueuedCandidate[],
  photosOf?: PhotoLookup,
  weights?: ReadonlyMap<string, number>,
): Set<string> {
  const outlets = new Set(group.map((c) => outletKey(c.source)));
  if (!photosOf || outlets.size < 2) return outlets;
  const seen = group.map((c) => {
    const p = photosOf(c);
    return { outlet: outletKey(c.source), photos: p?.photos, at: p?.publishedAt ?? c.publishedAt };
  });
  const parent = new Map([...outlets].map((o) => [o, o]));
  const root = (o: string): string => (parent.get(o) === o ? o : root(parent.get(o)!));
  for (let i = 0; i < seen.length; i++)
    for (let j = i + 1; j < seen.length; j++) {
      const [a, b] = [seen[i]!, seen[j]!];
      if (a.outlet !== b.outlet && sharePhoto(a.photos, b.photos) && withinPhotoWindow(a.at, b.at))
        parent.set(root(a.outlet), root(b.outlet));
    }
  const strongest = new Map<string, string>();
  for (const o of outlets) {
    const r = root(o);
    const best = strongest.get(r);
    if (
      best === undefined ||
      (weights?.get(o) ?? NEUTRAL_WEIGHT) > (weights?.get(best) ?? NEUTRAL_WEIGHT)
    )
      strongest.set(r, o);
  }
  return new Set(strongest.values());
}

/** Two independent outlets whose measured record carries the evidence bar. */
export function corroborated(
  group: readonly QueuedCandidate[],
  weights?: ReadonlyMap<string, number>,
  photosOf?: PhotoLookup,
): boolean {
  const outlets = outletsOf(group, photosOf, weights);
  return (
    outlets.size >= CORROBORATING_OUTLETS &&
    evidenceFrom(outlets, weights) >= CORROBORATION_EVIDENCE
  );
}

export type QueueStandingKind =
  | "ready"
  | "awaiting_second_outlet"
  | "weak_outlets"
  | "known_name"
  | "namesake"
  | "awaiting_adjudication"
  | "unsettled_match"
  | "dangling_match"
  | "unreviewed"
  | "low_confidence"
  | "no_name"
  | "not_a_system"
  | "suppressed"
  | "unusable_name";

/** The closed list, in the order the breakdown shows it. */
export const QUEUE_STANDINGS: readonly QueueStandingKind[] = [
  "ready",
  "awaiting_second_outlet",
  "weak_outlets",
  "known_name",
  "namesake",
  "awaiting_adjudication",
  "unsettled_match",
  "dangling_match",
  "unreviewed",
  "low_confidence",
  "not_a_system",
  "suppressed",
  "unusable_name",
  "no_name",
];

export const STANDING_LABELS: Record<QueueStandingKind, string> = {
  ready: "Corroborated",
  awaiting_second_outlet: "Waiting for a second outlet",
  weak_outlets: "Outlets too weak to corroborate",
  known_name: "Name is now a catalogue name",
  namesake: "Shares its name with an entry",
  awaiting_adjudication: "Waiting for the deep model",
  unsettled_match: "Match not settled",
  dangling_match: "Matched entry gone",
  unreviewed: "No model reviewed it",
  low_confidence: "Low confidence",
  not_a_system: "Not a system name",
  suppressed: "Name learned as a negative",
  unusable_name: "Name too short to match",
  no_name: "No name",
};

/** What the post behind a candidate allows, for the candidates no model reviewed. */
export interface PostState {
  /** The post was processed and still holds its text, so it can be read again. */
  hasText: boolean;
  /** The queue already handed this post back once. */
  handedBack: boolean;
  /** A re-analysis is queued and has not run yet. */
  queued: boolean;
  /** Perceptual hashes of the post's evidence images, and when it was published. */
  photos?: readonly string[] | undefined;
  publishedAt?: string | undefined;
}

export interface StandingContext {
  /** Every stored candidate, or the pending ones with `settled` beside them. */
  candidates: readonly Candidate[];
  /** What the settled candidates say, for a caller that does not hold them. */
  settled?: Pick<SettledFacts, "learned" | "revivable"> | undefined;
  /** The stored catalogue (merge redirects included). */
  drones: readonly Drone[];
  now: number;
  outletWeights?: ReadonlyMap<string, number> | undefined;
  posts?: ((dispatchId: string) => PostState | undefined) | undefined;
  /** Where candidates' posts share a photo, their outlets count once. Absent: outlets as before. */
  photosOf?: PhotoLookup | undefined;
  /**
   * False when no model of another family is configured to ask a second time; a match the first
   * model could not settle then ages out after the first asking. Undefined reads as "one may be".
   */
  secondReader?: boolean | undefined;
  /** What the sentences call an entry; its own name unless a page says otherwise. */
  nameOf?: NameOf | undefined;
  /** The `queue_drain` switch. Off, only a low-confidence candidate ages out (the old rule). */
  drain?: boolean | undefined;
}

export interface QueueStanding {
  standing: QueueStandingKind;
  label: string;
  /** One sentence: what resolves it, and when. */
  resolves: string;
  /** When the queue discards it by itself, if it will: the reason and the time it falls due. */
  ageOut?: { reason: NonNullable<Candidate["agedOut"]>["reason"]; due: number };
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** "on 2026-12-20", or "on the next sync" once the date has passed. */
function when(due: number, now: number): string {
  return due <= now ? "on the next sync" : `on ${day(due)}`;
}

/**
 * The standing of every pending candidate. Built once per call: the learned negatives, the
 * corroboration groups and the catalogue view are shared by all of them.
 */
export function queueStandings(ctx: StandingContext): Map<string, QueueStanding> {
  const drain = ctx.drain ?? true;
  const nameOf: NameOf = ctx.nameOf ?? ((d) => d.name);
  const called = (d: Drone | undefined) => d && nameOf(d);
  const view = catalogueView(ctx.drones);
  const visible = new Set(view.map((d) => d.id));
  const byId = new Map(ctx.drones.map((d) => [d.id, d]));
  const suppressed = suppressedNameKeys(ctx.candidates, ctx.drones);
  for (const key of ctx.settled?.learned ?? []) suppressed.add(key);
  const inPlay = withRevivable(ctx.candidates, ctx.settled);
  const groups = corroborationGroups(inPlay, suppressed, drain);
  // The page gives only its post states; the photos of a post are read from them.
  const photosOf: PhotoLookup | undefined =
    ctx.photosOf ??
    (ctx.posts
      ? (c) => {
          const s = c.dispatchId ? ctx.posts!(c.dispatchId) : undefined;
          return s?.photos?.length ? { photos: s.photos, publishedAt: s.publishedAt } : undefined;
        }
      : undefined);
  const out = new Map<string, QueueStanding>();
  const ownNames = ownNameIndex(view);

  for (const c of ctx.candidates) {
    if (c.status !== "pending") continue;
    // An analyst's return from "set aside" restarts every age rule.
    const created = candidateClock(c);
    const at = (period: number) => created + period;
    const weak = c.extraction.confidence < AGE_OUT_BELOW;
    const make = (
      standing: QueueStandingKind,
      resolves: string,
      ageOut?: QueueStanding["ageOut"],
    ): QueueStanding => ({
      standing,
      label: STANDING_LABELS[standing],
      resolves,
      ...(ageOut ? { ageOut } : {}),
    });
    // The old rule, kept whatever the switch says: weak and a week old goes.
    const lowConfidenceAgeOut = weak
      ? ({ reason: "low_confidence", due: at(AGE_OUT_MS) } as const)
      : undefined;
    const lowConfidence = () =>
      make(
        "low_confidence",
        `Discarded ${when(at(AGE_OUT_MS), ctx.now)} unless a second report or an analyst settles it.`,
        lowConfidenceAgeOut,
      );

    const matchId = c.extraction.matchId;
    if (matchId) {
      if (weak) {
        out.set(c.id, lowConfidence());
      } else if (!visible.has(canonicalId(matchId, byId))) {
        out.set(
          c.id,
          make(
            "dangling_match",
            "The entry it was matched to no longer exists; it is released as a new name on the next sync.",
          ),
        );
      } else if (!c.adjudicatedAt && c.nameMatchedAt) {
        out.set(
          c.id,
          make("known_name", KNOWN_NAME_SENTENCE(called(byId.get(canonicalId(matchId, byId))))),
        );
      } else if (!c.adjudicatedAt) {
        out.set(
          c.id,
          make(
            "awaiting_adjudication",
            "The deep model is asked once whether it is the matched entry (10 a sync); it is merged or released on a confident answer.",
          ),
        );
      } else {
        const settledByNone = !!c.adjudicatedSecondAt || ctx.secondReader === false;
        const due = at(LONG_AGE_OUT_MS);
        out.set(
          c.id,
          make(
            "unsettled_match",
            !drain
              ? "The deep model was not confident either way; an analyst decides."
              : settledByNone
                ? `No model settled the match; discarded ${when(due, ctx.now)} unless an analyst resolves it.`
                : `The deep model was not confident; a model of another family is asked once, and if neither settles it, it is discarded ${when(due, ctx.now)}.`,
            drain && settledByNone ? { reason: "unsettled", due } : undefined,
          ),
        );
      }
      continue;
    }

    const block = newNameBlock(c, suppressed);
    if (
      block === "no_name" ||
      block === "not_a_system" ||
      block === "unusable_name" ||
      block === "suppressed"
    ) {
      const due = at(AGE_OUT_MS);
      const why = {
        no_name: "It has no name",
        not_a_system:
          "Its name reads as an organisation, as its own outlet or as a production standard alone",
        unusable_name: "Its name is too short to compare",
        suppressed: "Its name was learned as not a system",
      }[block];
      out.set(
        c.id,
        make(
          block,
          drain
            ? `${why}, so no report can corroborate it; discarded ${when(due, ctx.now)}.`
            : `${why}, so no report can corroborate it; an analyst decides${weak ? ` (or it is discarded ${when(due, ctx.now)} for low confidence)` : ""}.`,
          drain ? { reason: "not_a_system", due } : lowConfidenceAgeOut,
        ),
      );
      continue;
    }
    if (block === "low_confidence") {
      out.set(c.id, lowConfidence());
      continue;
    }
    if (block === "unreviewed") {
      const due = at(LONG_AGE_OUT_MS);
      const post = c.dispatchId ? ctx.posts?.(c.dispatchId) : undefined;
      const hasPost = !!c.dispatchId && (ctx.posts ? !!post?.hasText : true);
      const handedBack = !!post?.handedBack || !!c.reanalysisRequestedAt;
      const settled = !hasPost || handedBack;
      out.set(
        c.id,
        make(
          "unreviewed",
          !drain
            ? "No model has read it, so it is never corroborated; an analyst decides."
            : !hasPost
              ? `No model has read it and there is no post to read again; discarded ${when(due, ctx.now)}.`
              : post?.queued
                ? "Its post is queued to be read again by a model."
                : handedBack
                  ? `Its post was read again and no model reviewed it; discarded ${when(due, ctx.now)}.`
                  : `Its post is handed back for analysis (25 a sync); if no model reviews it, it is discarded ${when(due, ctx.now)}.`,
          drain && settled && !post?.queued ? { reason: "unreviewed", due } : undefined,
        ),
      );
      continue;
    }

    if (c.refusedEntryId) {
      const due = at(LONG_AGE_OUT_MS);
      const entry =
        called(byId.get(canonicalId(c.refusedEntryId, byId))) ?? "the entry of that name";
      out.set(
        c.id,
        make(
          "namesake",
          `${c.refusedBy ? `An analyst took it back out of ${entry}` : `A model read it as something else than ${entry}`}, so other reports of the name do not count for it; ${drain ? `set aside ${when(due, ctx.now)} unless an analyst decides` : "an analyst decides"}.`,
          drain ? { reason: "uncorroborated", due } : lowConfidenceAgeOut,
        ),
      );
      continue;
    }

    const key = phoneticKey(c.extraction.name!.trim());
    const group = groups.get(key) ?? [c];
    const outlets = outletsOf(group, photosOf, ctx.outletWeights);
    if (corroborated(group, ctx.outletWeights, photosOf)) {
      out.set(
        c.id,
        make(
          "ready",
          `${outlets.size} independent outlets report the name; it is promoted (or merged into the entry that has it) on the next sync.`,
        ),
      );
      continue;
    }
    const named = drain ? nameMatchOf(c, ownNames) : undefined;
    if (named) {
      out.set(
        c.id,
        make("known_name", KNOWN_NAME_SENTENCE(called(byId.get(named.id)) ?? named.name)),
      );
      continue;
    }
    const due = at(LONG_AGE_OUT_MS);
    const ageOut = drain ? ({ reason: "uncorroborated", due } as const) : lowConfidenceAgeOut;
    const tail = drain
      ? `otherwise it is set aside ${when(due, ctx.now)} and counted again if the name is reported later`
      : "an analyst decides";
    out.set(
      c.id,
      outlets.size >= CORROBORATING_OUTLETS
        ? make(
            "weak_outlets",
            `${outlets.size} outlets report the name but their record is too thin to carry it; a stronger outlet reporting it promotes it, ${tail}.`,
            ageOut,
          )
        : make(
            "awaiting_second_outlet",
            `One outlet reported the name; a second independent outlet reporting it promotes it, ${tail}.`,
            ageOut,
          ),
    );
  }
  return out;
}

const KNOWN_NAME_SENTENCE = (name: string | undefined) =>
  `Its name is now the catalogue's own name for ${name ?? "an entry"}; the deep model is asked once whether it is that entry (10 a sync), and merges or releases it on a confident answer.`;

/** The age clock of a candidate: its creation, or the analyst's return to the queue if later. */
export function candidateClock(c: Candidate): number {
  const created = Date.parse(c.createdAt);
  const restored = c.restoredAt ? Date.parse(c.restoredAt) : NaN;
  return Number.isFinite(restored) && restored > created ? restored : created;
}

/**
 * The entry each name key (`numeralKey`) belongs to by the entry's OWN name (`name` or
 * `cyrillic`, never an alias). A key two entries share maps to null: it names no single entry.
 */
export function ownNameIndex(view: readonly Drone[]): Map<string, Drone | null> {
  const index = new Map<string, Drone | null>();
  for (const d of view) {
    const keys = new Set(
      [d.name, d.cyrillic ?? ""].map((n) => numeralKey(n)).filter((k) => k.length >= 3),
    );
    for (const k of keys) index.set(k, index.has(k) ? null : d);
  }
  return index;
}

const asDigits = (n: string) => {
  const t = trailingNumeral(n);
  return t ? `${t.stem} ${t.number}` : n;
};

/**
 * The entry a new name has become the own name of: unmatched, never matched this way before,
 * and not a numbered sibling (the guard recall and the merge gate use). The caller sets the
 * match; the deep model decides whether it holds.
 */
export function nameMatchOf(
  c: Candidate,
  index: ReadonlyMap<string, Drone | null>,
): Drone | undefined {
  const name = c.extraction.name?.trim();
  if (!name || c.extraction.matchId || c.nameMatchedAt) return undefined;
  // A trailing Roman numeral is its number here ("Geran IV" is "Geran-4"); numeralKey is not
  // phoneticKey, so the merge gate and the duplicate suggestions do not see it.
  const key = numeralKey(name);
  const entry = index.get(key);
  if (!entry) return undefined;
  const ok = [entry.name, entry.cyrillic ?? ""].some((n) => {
    if (!n || numeralKey(n) !== key) return false;
    // The numeral read as digits here too, or the designation parser would call "Geran Mk IV" a
    // block of Geran and "Geran-4" a model of it.
    const rel = designationRelation(asDigits(name), asDigits(n));
    return rel === "same" || rel === "unrelated";
  });
  return ok ? entry : undefined;
}

/** What the page lists under "Set aside by the system", with the way back. */
export const SET_ASIDE_LABELS: Record<NonNullable<Candidate["agedOut"]>["reason"], string> = {
  low_confidence: "Low confidence",
  not_a_system: "Not a system name",
  uncorroborated: "Uncorroborated",
  unsettled: "Match not settled",
  unreviewed: "No model reviewed it",
};

/** Candidates the system discarded by age: never an analyst's own discard. Newest first, capped. */
export function setAsideByTheSystem(all: readonly QueuedCandidate[], limit = 50) {
  const set = all
    .filter((c) => c.status === "discarded" && c.resolvedBy !== "analyst" && c.agedOut)
    .sort((a, b) => b.agedOut!.at.localeCompare(a.agedOut!.at));
  const counts = new Map<string, number>();
  for (const c of set) counts.set(c.agedOut!.reason, (counts.get(c.agedOut!.reason) ?? 0) + 1);
  return {
    total: set.length,
    byReason: [...counts].map(([reason, count]) => ({
      reason: reason as keyof typeof SET_ASIDE_LABELS,
      label: SET_ASIDE_LABELS[reason as keyof typeof SET_ASIDE_LABELS],
      count,
    })),
    items: set.slice(0, limit),
  };
}

/**
 * The patch that returns a set-aside candidate to the queue: pending, the marker gone, the clock
 * restarted. The repositories merge a patch, so an undefined value clears the key.
 */
export function returnToQueuePatch(at: string): Partial<Candidate> {
  return {
    status: "pending",
    restoredAt: at,
    agedOut: undefined,
    resolvedBy: undefined,
  } as unknown as Partial<Candidate>;
}

/** Puts a returned candidate back as it was set aside (the page's Undo). */
export function undoReturnPatch(before: QueuedCandidate): Partial<Candidate> {
  return {
    status: before.status,
    resolvedBy: before.resolvedBy,
    agedOut: before.agedOut,
    restoredAt: before.restoredAt,
  } as unknown as Partial<Candidate>;
}

/** The standing of one candidate. Prefer `queueStandings` for a list: it shares the grouping work. */
export function queueStanding(c: Candidate, ctx: StandingContext): QueueStanding | undefined {
  return queueStandings(ctx).get(c.id);
}

/** (standing, count) in the closed list's order, empty ones left out. */
export function standingBreakdown(
  standings: ReadonlyMap<string, QueueStanding>,
): { standing: QueueStandingKind; label: string; count: number }[] {
  const counts = new Map<QueueStandingKind, number>();
  for (const s of standings.values()) counts.set(s.standing, (counts.get(s.standing) ?? 0) + 1);
  return QUEUE_STANDINGS.filter((k) => counts.has(k)).map((k) => ({
    standing: k,
    label: STANDING_LABELS[k],
    count: counts.get(k)!,
  }));
}
