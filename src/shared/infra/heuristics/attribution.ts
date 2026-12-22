import { mentionsName } from "@/entities/drone/name-key";
import { namedIn, type Named } from "./names";

/**
 * Which clauses of a post are about which of the systems it names, and so whose the facts in them
 * can be.
 *
 * Clauses break on a line break as well as on sentence punctuation, because the fact matcher is
 * line-scoped: a cue and its measurement must sit on the same line (see measureCue). A clause that
 * spanned lines would hand one system's facts to whichever other system happened to be named in
 * the same block. The clauses of one system are joined with a newline for the same reason: two of
 * them cannot be read as one measurement.
 */
const CLAUSE = /(?<=[.!?;])\s+|\r?\n+/;

/** How far into a clause its subject stands. */
const HEAD = 60;

/**
 * The clause's opening, where its subject is. What follows a colon is a label's value: in "Role:
 * replacement for the MQ-9A Reaper" the sheet is still about the system it started with.
 */
const head = (clause: string) => clause.slice(0, HEAD).split(":", 1)[0]!;

/**
 * How many sentences a subject is carried on without being named again. Prose soon turns to
 * something else; the lines of a spec sheet do not, so they are not counted.
 */
const CARRIED = 2;
/** A designation the post may not have introduced as a system: "The RQ-70 is built for...". */
const DESIGNATION = /(?<![\p{L}\p{N}-])\p{Lu}{1,5}[-‐‑]\d/u;
/** What turns to something else without a name the catalogue has: "a similar interceptor". */
const ANOTHER =
  /(?<!\p{L})(?:another|similar|previous|rivals?|(?:схож|інш|попередн|похож|друг|предыдущ)\p{L}*)(?!\p{L})/iu;
const SHEET_LINE = /^\s*(?:[•●▪▫◦‣✦➤*–—-]|\S[^:.!?\n]{0,60}:)/;

/** "In addition to the Squire, ...", "Unlike the Shahed, ...": what follows is about another. */
const ASIDE =
  /^\s*(?:in addition to|unlike|compared (?:to|with)|besides|alongside|similar to|на відміну від|(?:о)?крім|порівняно з|в отличие от|кроме|помимо|по сравнению с)(?!\p{L})[^,\n]{0,80},/iu;
/** Its subject is the one before, not the name further in: "It was developed from the Albatros". */
const PRONOUN = /^\s*(?:it|its|they|he|she|він|вона|воно|вони|он|она|оно|они)(?!\p{L})/iu;

/** A system to look for, and whether its names are surely a system's. */
export interface Subject extends Named {
  /**
   * False for a capitalised phrase the detector could not tell from a name ("Interceptor Drones",
   * "Key Points"): it keeps the clauses that name it, but does not take the subject from a system.
   */
  sure: boolean;
}

/**
 * One text per system, in the order given: every clause that names it, and the clauses after one
 * whose subject it is that name no other system ("It has a range of 40 km", a spec sheet's lines).
 * A clause that opens with two systems, or with a new one, ends the carrying.
 */
export function clausesOf(raw: string, systems: readonly Subject[]): string[] {
  const own: string[][] = systems.map(() => []);
  // A phrase that may be no name takes no mention from a system: "Skyhammer Interceptor".
  const certain = systems.filter((s) => s.sure);
  const surelyIn = (text: string) => namedIn(text, certain).map((h) => systems.indexOf(h.system));
  let subject: number | undefined;
  let since = 0;
  for (const clause of raw.split(CLAUSE)) {
    const phrases = systems.flatMap((s, i) =>
      !s.sure && s.names.some((n) => mentionsName(clause, n)) ? [i] : [],
    );
    const inClause = surelyIn(clause);
    const named = [...inClause, ...phrases];
    for (const i of named) own[i]!.push(clause);
    const main = clause.replace(ASIDE, "");
    const sure = main === clause ? inClause : surelyIn(main);
    if (!sure.length) {
      if (subject === undefined || named.includes(subject)) continue;
      const prose = !SHEET_LINE.test(clause);
      if (prose && (++since > CARRIED || DESIGNATION.test(head(clause)) || ANOTHER.test(clause)))
        subject = undefined;
      else if (/\d/.test(clause)) own[subject]!.push(clause);
      continue;
    }
    since = 0;
    if (PRONOUN.test(main)) continue;
    const opening = head(main);
    const opens = sure.filter((i) => systems[i]!.names.some((n) => mentionsName(opening, n)));
    if (opens.length) subject = opens.length === 1 ? opens[0] : undefined;
    // Another system named further in may be what the next sentence is about.
    else if (subject !== undefined && !sure.includes(subject)) subject = undefined;
    // "The company unveiled its new Hornet": but not when another name stands beside it.
    else if (subject === undefined && named.length === 1 && !clause.includes(":"))
      subject = named[0];
  }
  return own.map((clauses) => clauses.join("\n"));
}
