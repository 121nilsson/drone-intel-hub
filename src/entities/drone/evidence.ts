import { claimCounts, claimGrade } from "./claim-review";
import { consensus } from "./consensus";
import { isHardwareFigure } from "./headline-figure";
import { attributeSemantic } from "./spec-engine";
import type { Drone } from "./types";

/**
 * How much of what the catalogue says about a system is confirmed: of the measures it holds a
 * figure for, how many rest on a claim a check, an analyst or a voting second reader vouches for
 * (claimGrade). A measure held under two keys or two scopes is one measure. Events, deals and
 * programme numbers are not figures of the system. Pure.
 */
export type EvidenceLevel = "confirmed" | "unconfirmed" | "none";
export const EVIDENCE_LEVELS: readonly EvidenceLevel[] = ["confirmed", "unconfirmed", "none"];

export interface Evidence {
  /** Measures with a figure. */
  figures: number;
  /** Those of them with a confirmed one. */
  confirmed: number;
  level: EvidenceLevel;
}

const read = (specs: Drone["specs"]): Evidence => {
  const measures = new Map<string, boolean>();
  for (const s of specs) {
    const semantic = attributeSemantic(s);
    if (!isHardwareFigure(s, semantic)) continue;
    if (!/\d/.test(consensus(s).display)) continue;
    const sure = s.claims.some((c) => claimCounts(c) && claimGrade(c) === "confirmed");
    measures.set(semantic, sure || !!measures.get(semantic));
  }
  const confirmed = [...measures.values()].filter(Boolean).length;
  return {
    figures: measures.size,
    confirmed,
    level: confirmed ? "confirmed" : measures.size ? "unconfirmed" : "none",
  };
};

// A list asks for every system on every filter change; an edit replaces `specs`, so its identity
// is what the answer belongs to.
const known = new WeakMap<Drone["specs"], Evidence>();

export function evidenceOf(d: Pick<Drone, "specs">): Evidence {
  let e = known.get(d.specs);
  if (!e) known.set(d.specs, (e = read(d.specs)));
  return e;
}

/** "2 of 5 confirmed", or that there is nothing to confirm. */
export const evidenceText = (e: Evidence): string =>
  e.figures ? `${e.confirmed} of ${e.figures} confirmed` : "no figure";
