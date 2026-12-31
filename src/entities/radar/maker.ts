import { isReferenceClaim } from "@/entities/briefing/reference";
import { figureStanding, type FigureStanding } from "@/entities/drone/capabilities";
import { SAME_FIGURE, readFigure, type Consensus } from "@/entities/drone/consensus";
import { HEADLINE_MEASURES, inCatalogueScope } from "@/entities/drone/headline-count";
import { isoDay, publishedDay } from "@/entities/drone/picture-changes";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { clusterObservations } from "@/entities/drone/verification-sources";
import {
  claimInterest,
  profileOfClaim,
  sourceInterest,
  sourceProfiles,
  type SourceProfile,
} from "@/entities/source/source-interest";
import type { MonitoredSource } from "@/entities/source/types";
import { apart, outletName } from "./figures";

/**
 * Headline figures where two parties each state a value and the two are not the same: further apart than
 * two sources may be without disagreeing (`far`), or only more than two may round apart. With the first
 * alone the list had one row on 31 December 2026, and that one was a misreading. The parties are the maker and everybody else, and, once the source behind
 * enough claims has a known kind and side, Russian against Ukrainian sources and official against
 * independent ones. It stands for as long as they differ, so it is no list of the week. Pure.
 */

/** The share of claims whose source has a known kind and side that the other groupings wait for. */
export const KNOWN_SHARE = 0.6;
export const MAX_SPLIT = 15;

/** Two values of one figure, as the consensus takes them: within what two sources may round apart. */
const ROUNDING = { rel: SAME_FIGURE, abs: 0 };

/** What one party states, read as the catalogue reads a figure, from that party's claims alone. */
export interface Party {
  value: string;
  standing: FigureStanding;
  /** Outlets that give the value, three at most. */
  by: string[];
  /** Separate outlets that give it, and those of the party that give any value. */
  sources: number;
  of: number;
}

export interface SplitRow {
  /** The entry and the attribute. */
  key: string;
  id: string;
  name: string;
  label: string;
  one: Party;
  other: Party;
  /** Further apart than two sources may be without disagreeing. */
  far: boolean;
  /** What the catalogue shows now, and whose value that is. */
  shown: { value: string; standing: FigureStanding; disputed: boolean };
  shows: "one" | "other" | "both" | "neither";
  /** The day from which both values had been stated; the day we read one that has no date. */
  since: string;
  dated: boolean;
  /** The entry's maker, where it is not the source that speaks as one. */
  entryMaker?: string;
}

export interface Split {
  rows: SplitRow[];
  over: number;
  /** Headline figures on which both parties state a value. */
  figures: number;
}

export interface Known {
  /** Claims from posts, and those from a source whose kind and side are known. */
  claims: number;
  known: number;
  need: number;
}

export interface WhoSays {
  maker: Split;
  known: Known;
  /** Russian against Ukrainian sources, and official against independent; absent until `known` is there. */
  sides?: Split;
  official?: Split;
}

export interface WhoSaysInput {
  view: readonly Drone[];
  sources: readonly MonitoredSource[];
  publishedAt: ReadonlyMap<string, string>;
  networks?: ReadonlyMap<string, string> | undefined;
}

type Side = "one" | "other" | undefined;

const byKind = (p: SourceProfile | undefined): Side =>
  p?.kind === "official" ? "one" : p?.alignment === "independent" ? "other" : undefined;
const bySide = (p: SourceProfile | undefined): Side =>
  p?.alignment === "RU" ? "one" : p?.alignment === "UA" ? "other" : undefined;

/** Claims a report made: starting data and an encyclopedia are nobody's word here. */
const reported = (claims: readonly SpecClaim[]) =>
  claims.filter((c) => c.sourceId && !isReferenceClaim(c));

/** Systems read in one step. */
const STEP_SYSTEMS = 200;

export function* whoSays(input: WhoSaysInput): Generator<void, WhoSays> {
  const { view, networks } = input;
  const profiles = sourceProfiles(input.sources);
  let claims = 0;
  let known = 0;
  for (const d of view)
    for (const c of d.specs.flatMap((s) => reported(s.claims))) {
      const source = profileOfClaim(c, profiles);
      claims++;
      if (source?.kind && source.alignment) known++;
    }
  yield;

  /** A maker speaks of its own system: one that writes of another's is anybody else. */
  const isMaker = (c: SpecClaim, d: Drone) =>
    profileOfClaim(c, profiles)?.kind === "manufacturer" &&
    claimInterest(c, profiles, d) === "own_side";
  /** Whether a maker's source goes by the entry's own maker, and not only by its country. */
  const named = (c: SpecClaim, d: Drone) =>
    sourceInterest(profileOfClaim(c, profiles), { ...d, origin: "??" }) === "own_side";

  function* split(of: (c: SpecClaim, d: Drone) => Side): Generator<void, Split> {
    const rows: SplitRow[] = [];
    let figures = 0;
    for (const [i, d] of view.entries()) {
      if (i % STEP_SYSTEMS === STEP_SYSTEMS - 1) yield;
      if (!inCatalogueScope(d)) continue;
      for (const spec of d.specs) {
        if (!HEADLINE_MEASURES.has(attributeSemantic(spec))) continue;
        const said = { one: [] as SpecClaim[], other: [] as SpecClaim[] };
        for (const c of reported(spec.claims)) {
          const side = of(c, d);
          if (side) said[side].push(c);
        }
        if (!said.one.length || !said.other.length) continue;
        const [one, other] = [said.one, said.other].map((c) => partyOf(spec, c, networks));
        if (!one || !other) continue;
        figures++;
        if (!apart(spec, one.figure, other.figure, ROUNDING)) continue;
        rows.push(rowOf(d, spec, one, other, input.publishedAt));
      }
    }
    rows.sort(
      (a, b) =>
        Number(b.far) - Number(a.far) ||
        Number(bothConfirmed(b)) - Number(bothConfirmed(a)) ||
        b.since.localeCompare(a.since) ||
        a.key.localeCompare(b.key),
    );
    return { rows: rows.slice(0, MAX_SPLIT), over: rows.length, figures };
  }

  const maker = yield* split((c, d) => (isMaker(c, d) ? "one" : "other"));
  for (const r of maker.rows) {
    const d = view.find((x) => x.id === r.id)!;
    const spec = d.specs.find((s) => `${d.id}|${s.key}` === r.key)!;
    const own = reported(spec.claims).filter((c) => isMaker(c, d));
    if (d.manufacturer && !own.some((c) => named(c, d))) r.entryMaker = d.manufacturer;
  }
  yield;
  const list: WhoSays = { maker, known: { claims, known, need: KNOWN_SHARE } };
  if (!isKnown(list.known)) return list;
  const sides = yield* split((c) => bySide(profileOfClaim(c, profiles)));
  yield;
  const official = yield* split((c) => byKind(profileOfClaim(c, profiles)));
  return { ...list, sides, official };
}

/** Enough claims have a source of known kind and side for the other groupings. */
export const isKnown = ({ claims, known, need }: Known): boolean =>
  claims > 0 && known / claims >= need;

export const bothConfirmed = (r: Pick<SplitRow, "one" | "other">): boolean =>
  r.one.standing === "confirmed" && r.other.standing === "confirmed";

interface Stated {
  party: Party;
  figure: Consensus;
  /** The claims that give the value. */
  giving: SpecClaim[];
}

/** Undefined when none of the claims counts, as when every one was rejected. */
function partyOf(
  spec: SpecAttribute,
  claims: SpecClaim[],
  networks: ReadonlyMap<string, string> | undefined,
): Stated | undefined {
  const mine = { ...spec, claims };
  const { figure, sources } = readFigure(mine);
  if (!sources.length) return undefined;
  // A range or a bound is given by no point, so then every counted source speaks for it.
  const same = sources.filter((s) => s.gives === "figure");
  const giving = (same.length ? same : sources).flatMap((s) => s.speaking);
  const separate = (of: readonly SpecClaim[]) => clusterObservations(of, { networks }).length;
  return {
    figure,
    giving,
    party: {
      value: figure.display,
      standing: figureStanding(mine, figure),
      by: [...new Set(giving.map(outletName))].slice(0, 3),
      sources: separate(giving),
      of: separate(sources.flatMap((s) => s.claims)),
    },
  };
}

function rowOf(
  d: Drone,
  spec: SpecAttribute,
  one: Stated,
  other: Stated,
  publishedAt: ReadonlyMap<string, string>,
): SplitRow {
  const { figure } = readFigure(spec);
  const isOne = !apart(spec, one.figure, figure, ROUNDING);
  const isOther = !apart(spec, other.figure, figure, ROUNDING);
  const firsts = [one, other].map(({ giving }) =>
    giving
      .map((c) => {
        const day = publishedDay(c, { publishedAt });
        return { day: day || isoDay(c.date), dated: !!day };
      })
      .filter((x) => x.day)
      .reduce<{ day: string; dated: boolean } | undefined>(
        (a, b) => (a && a.day <= b.day ? a : b),
        undefined,
      ),
  );
  return {
    key: `${d.id}|${spec.key}`,
    id: d.id,
    name: d.name,
    label: spec.label,
    one: one.party,
    other: other.party,
    far: apart(spec, one.figure, other.figure),
    shown: {
      value: figure.display,
      standing: figureStanding(spec, figure),
      disputed: figure.disputed,
    },
    shows: isOne && isOther ? "both" : isOne ? "one" : isOther ? "other" : "neither",
    since:
      firsts
        .map((f) => f?.day ?? "")
        .sort()
        .at(-1) ?? "",
    dated: firsts.every((f) => f?.dated),
  };
}
