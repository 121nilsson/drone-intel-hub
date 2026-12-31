import { suspectVoice } from "@/entities/dispatch/injection-scan";
import {
  claimCounts,
  claimGrade,
  fromImage,
  heldForItsFigure,
  isSearchOnly,
  kindHolds,
  readerHolds,
  voteClosed,
  waitsForKnownOutlet,
} from "./claim-review";
import { readerStance } from "./entailment-verdict";
import { withoutReport } from "./starting-data";
import type { FigureKind, SpecAttribute, SpecClaim, VerificationCheck } from "./types";
import { effectiveVerdict } from "./verification-check";

/**
 * Why a figure is unconfirmed and what would confirm it, read from its claims' own record: the
 * check that is undecided and what the second reader answered. `claimGrade` is the rule this
 * describes. More outlets repeating a figure confirm nothing by themselves, so that is never given
 * as what it waits for. Pure.
 */

/** What can still confirm the claim as it stands, nearest first. */
export type ConfirmedBy =
  /** The second reader found it in the post and holds no vote on such figures yet. */
  | "reader_vote"
  /** Read from an image, and the model that read it holds no vote yet. */
  | "image_vote"
  /** The second reader has not read it. */
  | "reader"
  /** Our own search found it, and no outlet we follow states it. */
  | "known_outlet"
  /** The reader's vote is not let through yet for the rule that holds it. */
  | "vote_closed"
  /** Nothing about this claim will: it takes a report that passes the checks. */
  | "new_report";

const NEAREST: readonly ConfirmedBy[] = [
  "reader_vote",
  "image_vote",
  "reader",
  "known_outlet",
  "vote_closed",
  "new_report",
];

export interface UnconfirmedReason {
  /** Why, as part of a sentence: "the sentence may be about another system". */
  why: string;
  waitsFor: ConfirmedBy;
  /** What the second reader answered, when it read the claim and could not back it. */
  reader?: string;
}

const NO_REPORT = "no report on record gives it";

function whyOf(claim: SpecClaim, check: VerificationCheck | undefined): string {
  if (withoutReport(claim)) return NO_REPORT;
  if (!check) return "the checks could not settle it";
  if (check.kind === "identity") {
    if (check.held) return "the way it was matched to this system is on hold";
    switch (check.rule) {
      case "identity.other_named":
        return "the sentence names another system and not this one";
      case "identity.table_columns":
        return "it stands in a table with several columns, and the row does not say whose it is";
      case "identity.no_name":
      case "identity.quote_not_located":
      case "identity.post_names_this":
        return "the quoted sentence does not name this system";
      case "identity.carried":
      case "identity.carried_or_own":
        return "the report gives the figure to something the system carries";
      case "identity.namesake":
        return "the report is about another system with the same name";
      case "identity.price":
        return "the price may be for something else";
      default:
        return "the sentence may be about another system";
    }
  }
  switch (check.kind) {
    case "evidence_span":
      if (check.rule === "evidence_span.reference_import")
        return "read from a reference page, not a report";
      if (check.rule === "evidence_span.post_gone") return "its post is no longer in the archive";
      return claim.sourceId ? "no quote from the report was kept" : NO_REPORT;
    case "unit_dimension":
      return "the report does not show its unit";
    case "value_in_quote":
      return "the quote does not plainly state the value";
    case "image_text":
      return "read from an image by a model";
    case "attribute_words":
      if (check.rule === "attribute_words.plan" || check.rule === "attribute_words.planned_figure")
        return "the report describes a plan";
      if (check.rule === "attribute_words.programme_money")
        return "the money is a programme's, not one unit's price";
      if (check.rule === "attribute_words.one_flight") return "the report describes one flight";
      if (check.rule === "attribute_words.no_figure") return "the report gives no figure";
      if (check.rule === "attribute_words.traded_count")
        return "the report counts what was ordered or delivered";
      if (check.rule === "attribute_words.class_figure")
        return "the report gives the limit of a class of drones";
      if (check.rule === "attribute_words.muzzle_velocity")
        return "the figure is how fast a round leaves the gun";
      if (check.rule === "attribute_words.other_end")
        return "the figure is the wrong end: the nearest where the farthest is asked for, or the lowest for the highest";
      if (check.rule === "attribute_words.part_price") return "the price is for a part of it";
      if (check.rule === "attribute_words.on_water") return "the figure is for water, not for land";
      if (check.rule === "attribute_words.on_land") return "the figure is for land, not for water";
      if (check.rule === "attribute_words.radius")
        return "the figure is a radius, not how far it flies";
      return "the wording may describe something else";
    default:
      return "the checks could not settle it";
  }
}

const READER_SAID: Partial<Record<NonNullable<ReturnType<typeof readerStance>>, string>> = {
  absent: "the second reader did not find it in the report",
  legacy_opposes: "the second reader did not find it in the report",
  contradicts: "the second reader read something else in the report",
  uncertain: "the second reader could not tell",
};

/** What a reader found a held figure to be said of (figure-kind.ts). */
export const KIND_SAID: Partial<Record<FigureKind, string>> = {
  event: "the report tells of one occasion, not what the system can do",
  plan: "the report states a plan or a requirement, not what the system can do today",
};

function waitOf(claim: SpecClaim, undecided: readonly VerificationCheck[]) {
  // No reader is shown a claim without a post, and starting data has none.
  if (withoutReport(claim) || !claim.sourceId) return { waitsFor: "new_report" as const };
  // Only the image reader's vote covers image text, and only while nothing else is in doubt.
  if (fromImage(claim))
    return {
      waitsFor: undecided.every((c) => c.kind === "image_text")
        ? ("image_vote" as const)
        : ("new_report" as const),
    };
  // The checks left it open, and no reader's vote confirms a page only our own search knows.
  if (isSearchOnly(claim)) return { waitsFor: "new_report" as const };
  // No reader's vote lifts a rule about the figure itself.
  if (heldForItsFigure(claim)) return { waitsFor: "new_report" as const };
  const reading = claim.entailment;
  if (!reading) {
    // A post that has left the archive cannot be read again.
    const gone = undecided.some((c) => c.rule === "evidence_span.post_gone");
    if (gone) return { waitsFor: "new_report" as const };
    return { waitsFor: voteClosed(claim) ? ("vote_closed" as const) : ("reader" as const) };
  }
  const stance = readerStance(reading.verdict);
  if (stance === "supports") {
    // The conditions a vote has besides the reader's record (`stampReaderVotes`).
    if (reading.independence === "checked" && !suspectVoice(claim))
      return {
        waitsFor: voteClosed(claim) ? ("vote_closed" as const) : ("reader_vote" as const),
      };
    return {
      waitsFor: "new_report" as const,
      reader: "the second reader's answer cannot count for this report",
    };
  }
  const reader = stance ? READER_SAID[stance] : undefined;
  return { waitsFor: "new_report" as const, ...(reader ? { reader } : {}) };
}

/** Why one claim is unconfirmed; undefined when it is not, or does not count. */
export function claimReason(claim: SpecClaim): UnconfirmedReason | undefined {
  if (!claimCounts(claim) || claimGrade(claim) !== "unconfirmed") return undefined;
  if (waitsForKnownOutlet(claim))
    return {
      why: "found by our own search, on a site the system does not follow",
      waitsFor: "known_outlet",
    };
  if (kindHolds(claim)) return { why: KIND_SAID[claim.figureKind!.kind]!, waitsFor: "new_report" };
  if (readerHolds(claim))
    return {
      why: "the second reader says the report gives something else",
      waitsFor: "new_report",
    };
  const undecided = (claim.verification?.checks ?? []).filter(
    (c) => c.applicable && effectiveVerdict(c) === "uncertain",
  );
  return { why: whyOf(claim, undecided[0]), ...waitOf(claim, undecided) };
}

/**
 * Why a figure none of whose counted claims is confirmed is unconfirmed: the reason of the claim
 * nearest to being confirmed, since that one is enough. Reports come before starting data, as in
 * the consensus.
 */
export function unconfirmedReason(spec: Pick<SpecAttribute, "claims">) {
  const counted = spec.claims.filter(claimCounts);
  if (counted.some((c) => claimGrade(c) === "confirmed")) return undefined;
  const reported = counted.filter((c) => !withoutReport(c));
  const reasons = (reported.length ? reported : counted).flatMap((c) => claimReason(c) ?? []);
  return NEAREST.map((n) => reasons.find((r) => r.waitsFor === n)).find((r) => !!r);
}

const WAITS: Record<ConfirmedBy, string> = {
  reader_vote:
    "The second reader found it in the report; its word counts once it has earned a vote on such figures.",
  image_vote: "Waits for the image reader to earn a vote.",
  reader: "Waits for the second reader.",
  known_outlet: "Waits for an outlet the system follows to state the same figure.",
  vote_closed:
    "The second reader cannot confirm it yet where the sentence names another system. A report that passes the checks settles it.",
  new_report: "Waits for a report that passes the checks.",
};

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One reason as a sentence of its own, for the figure it belongs to. */
export const reasonText = (r: UnconfirmedReason): string =>
  `Unconfirmed: ${r.why}${r.reader ? `, and ${r.reader}` : ""}. ${WAITS[r.waitsFor]}`;

const listed = (names: readonly string[]) =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/**
 * The reasons of several figures, figures with the same one said together and the most common one
 * first: "Range and Endurance: no report on record states it. ..."
 */
export function reasonSentences(
  figures: readonly { label: string; reason: UnconfirmedReason }[],
): string[] {
  const groups = new Map<string, { labels: string[]; reason: UnconfirmedReason }>();
  for (const { label, reason } of figures) {
    const key = [reason.why, reason.reader, reason.waitsFor].join("|");
    const group = groups.get(key);
    if (group) group.labels.push(label);
    else groups.set(key, { labels: [label], reason });
  }
  return [...groups.values()]
    .sort((a, b) => b.labels.length - a.labels.length)
    .map(({ labels, reason: r }) =>
      sentence(
        `${listed(labels)}: ${r.why}${r.reader ? `, and ${r.reader}` : ""}. ${WAITS[r.waitsFor]}`,
      ),
    );
}
