import type { Capability } from "@/entities/drone/capabilities";
import {
  ANALYST_SOURCE,
  claimCounts,
  claimGrade,
  imageVouches,
} from "@/entities/drone/claim-review";
import { UNIT_UNKNOWN, type CountedSource, type FigureSupport } from "@/entities/drone/consensus";
import { readerStance } from "@/entities/drone/entailment-verdict";
import { withoutReport } from "@/entities/drone/starting-data";
import type { SpecClaim } from "@/entities/drone/types";
import { reasonText } from "@/entities/drone/unconfirmed-reason";
import { reportOf, whyOneSource } from "@/entities/drone/verification-sources";
import type { SourceInterest } from "@/entities/source/source-interest";
import { grouped } from "@/shared/ui/format";
import { supportDetail } from "./source-profiles";

/**
 * "Confirmed" says that a figure was read correctly from a report. Whether anyone else says so, and
 * how it is known, are questions of their own. The answers in words, for one figure.
 */

const MEANS =
  "Confirmed means that the figure was read correctly from the text, not that the report is right.";

/** What confirmed a source's figure, the strongest word first. */
const BY = ["an analyst", "the checks", "the second reader", "the image reader"] as const;

function confirmedBy(claims: readonly SpecClaim[]): (typeof BY)[number] | undefined {
  const how = claims
    .filter((c) => claimGrade(c) === "confirmed")
    .map((c) => {
      if (c.review?.verdict === "confirmed") return 0;
      if (c.verification?.state === "verified" || c.autoCorrection?.applied) return 1;
      return imageVouches(c) ? 3 : 2;
    });
  return how.length ? BY[Math.min(...how)] : undefined;
}

/** What the second reader answered about one value of a report, "" when it said nothing to go by. */
function readerSaid(claims: readonly SpecClaim[]): "agrees" | "else" | "absent" | "" {
  const said = claims.flatMap((c) => readerStance(c.entailment?.verdict) ?? []);
  if (said.includes("supports")) return "agrees";
  if (said.includes("contradicts")) return "else";
  return said.some((x) => x === "absent" || x === "legacy_opposes") ? "absent" : "";
}

const listed = (parts: readonly string[]) =>
  parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

/** Reports gave a value and none of them counts: rejected by a check, a reader or an analyst. */
const allRuledOut = ({ spec, sources, figure }: Capability) =>
  !sources.length &&
  !figure.heldBack &&
  spec.claims.some((c) => !withoutReport(c)) &&
  !spec.claims.some((c) => !withoutReport(c) && claimCounts(c));

/** Read from the claims that give each source's value, never from another value of its report. */
export function readCorrectly(of: Capability): string {
  const { standing, reason, sources, figure } = of;
  if (reason) return reasonText(reason);
  if (standing !== "confirmed")
    return allRuledOut(of)
      ? "No: every claim a report gave was ruled out."
      : "Not known: no check has settled this figure yet.";
  if (figure.display === UNIT_UNKNOWN)
    return "The number was, but nothing in the report shows its unit, so no figure is given.";
  const by = sources.map((s) => confirmedBy(s.speaking));
  const confirmed = by.filter(Boolean).length;
  // An earlier value of a figure that has changed, or one without a unit.
  if (!confirmed) return `What is confirmed is not the value counted here. ${MEANS}`;
  // What the reader says where the checks alone decided: elsewhere it is what confirmed the figure.
  const reader = sources.flatMap((s, i) =>
    by[i] === "the checks" ? [readerSaid(s.speaking)] : [],
  );
  if (sources.length === 1) {
    if (sources[0]!.speaking.some((c) => c.source === ANALYST_SOURCE))
      return "It was entered by an analyst, not read from a report.";
    const said = {
      agrees: ", and the second reader agrees",
      else: ", but the second reader read something else in the report",
      absent: ", but the second reader did not find it in the report",
      "": by[0] === "the second reader" ? "; the checks could not settle it" : "",
    }[reader[0] ?? ""];
    return `Confirmed by ${by[0]}${said}. ${MEANS}`;
  }
  const ways = BY.flatMap((way) => {
    const n = by.filter((x) => x === way).length;
    return n ? [`${n} by ${way}`] : [];
  });
  const all = confirmed === sources.length;
  const share = !all
    ? `${confirmed} of ${sources.length}`
    : confirmed === 2
      ? "both"
      : `all ${confirmed}`;
  const times = (x: string) => reader.filter((r) => r === x).length;
  const said = [
    times("agrees") && `agrees with ${times("agrees")}`,
    times("else") && `read something else in ${times("else")}`,
    times("absent") && `did not find the figure in ${times("absent")}`,
  ].filter((x): x is string => !!x);
  // Where no source gives it, it is the middle of a range (`whoElse` says so).
  const giving = sources.flatMap((s, i) => (s.gives === "figure" ? [by[i]] : []));
  const shown = !giving.length || giving.some(Boolean);
  return [
    all && ways.length === 1
      ? `What ${share} sources give is confirmed by ${by[0]}.`
      : `What ${share} sources give is confirmed: ${listed(ways)}.`,
    !shown && "The figure shown is not among what is confirmed.",
    said.length > 0 && `Of those the checks passed, the second reader ${listed(said)}.`,
    MEANS,
  ]
    .filter(Boolean)
    .join(" ");
}

const outletName = (c: SpecClaim) => c.source.split(" · ")[0]?.trim() || "unknown source";
const outletsOf = (claims: readonly SpecClaim[]) => [...new Set(claims.map(outletName))];

/** One counted source: who it is, what it gives, and why several reports or outlets are one. */
function sourceLine(s: CountedSource, names: ReadonlyMap<string, string>): string {
  const reports = new Set(s.claims.map(reportOf)).size;
  const parts = [`${outletsOf(s.claims).join(" + ")}: ${grouped(s.value)}`];
  if (reports > 1) {
    const latest =
      new Set(s.claims.map((c) => String(c.value))).size > 1 ? ", the latest speaks" : "";
    parts.push(`${reports} reports counted once (${whyOneSource(s.claims, names)})${latest}`);
  }
  if (s.interest === "own_side") parts.push("the system's own side");
  return parts.join(" · ");
}

export interface WhoElse {
  summary: string;
  /** The counted sources, every one of them once, by what they give. */
  lists: { label: string; lines: string[] }[];
  notes: string[];
}

const SIDE: Record<SourceInterest, string> = {
  own_side: "",
  third_party: ", a third party",
  unknown: ", unclassified",
};

function summaryOf(of: Capability, giving: number): string {
  const { figure: c, sources, leftOut } = of;
  if (!c.sources) {
    if (c.heldBack)
      return "Nobody that can be counted: nothing shows the unit of what the reports give.";
    return of.spec.claims.some((x) => !withoutReport(x))
      ? "Nobody that counts: what the reports gave was ruled out."
      : "Nobody: no report on record gives it.";
  }
  if (c.sources === 1) {
    const side = SIDE[sources[0]!.interest ?? "own_side"];
    return leftOut.some((x) => !withoutReport(x))
      ? `Only one source counts${side}.`
      : `Nobody else: it rests on one source${side}.`;
  }
  const counted = c.support ? supportDetail(c.support) : `${c.sources} independent sources`;
  const share =
    giving && giving < c.sources
      ? ` ${giving} of them ${giving === 1 ? "gives" : "give"} this figure.`
      : "";
  return `${counted}.${share}`;
}

/** The sources the figure's own count is made of (`CountedSource`), never another count of them. */
export function whoElse(of: Capability, names: ReadonlyMap<string, string>): WhoElse {
  const { figure: c, sources, leftOut } = of;
  const giving = (gives: CountedSource["gives"]) =>
    sources.filter((s) => s.gives === gives).map((s) => sourceLine(s, names));
  const [same, other, wording] = [giving("figure"), giving("other"), giving("wording")];
  const lists = [
    { label: other.length || wording.length ? "Give this figure" : "", lines: same },
    { label: "Other values reported", lines: other },
    { label: "In words that cannot be compared with it", lines: wording },
  ].filter((l) => l.lines.length > 0);
  const notes = [
    !same.length &&
      sources.some((s) => s.gives === "other" && s.value.includes("–")) &&
      "No source gives exactly this figure: it is the middle of a range one of them gives.",
    c.disputed &&
      (other.length
        ? "Its sources give values too far apart to be the same figure."
        : "Its sources do not say the same."),
    leftOut.length > 0 &&
      `${leftOut.length} unconfirmed ${leftOut.length === 1 ? "claim" : "claims"} left out, from ${listed(outletsOf(leftOut))}.`,
    !!c.heldBack &&
      c.sources > 0 &&
      `${c.heldBack} ${c.heldBack === 1 ? "claim" : "claims"} left out: nothing shows the unit.`,
    c.sources > 1 &&
      "Outlets that often repeat each other are not known here, so two of these may be one.",
  ].filter((x): x is string => !!x);
  return { summary: summaryOf(of, same.length), lists, notes };
}

/**
 * Only an interest is known: whether a report measured, was told or estimated is not stored. ""
 * when no source speaks for the system's own side, and then nothing is said.
 */
export function howKnown(support: FigureSupport | undefined): string {
  if (!support?.ownSide) return "";
  const { ownSide, independent, unknown, ownSideOnly } = support;
  const whose = "the maker or the system's own side";
  if (ownSide === independent)
    return `${independent === 1 ? "Its source speaks" : "All its sources speak"} for ${whose}.`;
  const rest = ownSideOnly
    ? `; whose side the other ${unknown === 1 ? "one is" : `${unknown} are`} on is not known`
    : "";
  return `${ownSide} of ${independent} sources ${ownSide === 1 ? "speaks" : "speak"} for ${whose}${rest}.`;
}
