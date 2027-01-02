import type { VerificationCheck, VerificationKind, VerificationVerdict } from "./types";
import type { VerifierRule } from "./verification-rules";

/**
 * Bumping this re-verifies the whole catalogue on the next backfill. 2: identity anchored to the
 * evidence sentence with the extractor's strict matcher; sources counted per outlet. 3: claims
 * written without a post id are linked back to their post, and a missing post says why. 4: the
 * run moved to the server, which reads the whole archive; version 3 verdicts were written by the
 * browser over its newest 3,000 posts and called older posts "not in the archive". 5: names match
 * with real case endings only; "контракт" and "contrast" no longer name Contra. 6: a figure whose
 * clause names another target than its attribute ("vehicles at 12 km" as micro-drone range) fails.
 * 7: a claim whose quote does not state its value is uncertain, not verified (value-in-quote.ts).
 * 8: an altitude whose clause is a distance ("targets up to 2,000 km away") fails (altitude-check.ts).
 * 9: a figure whose reading is a whole sentence is uncertain (value-in-quote.ts readsAsSentence).
 * 10: a cruise speed whose words make it a top speed, or the reverse, fails (speed-check.ts).
 * 11: mm, cm and inches are units; a bare figure takes its attribute's unit; units compare by dimension.
 * 12: a count has no unit; "Number of missiles" was checked as a mass in kg and passed.
 * 13: bounds follow the entry's flight profile (a ballistic missile), and 161 stored claims got a
 * reading, so their unit and bounds checks can now run.
 * 14: an "It ..." evidence sentence is identified by the sentence before it, so a figure that
 * follows a sentence naming the system is no longer uncertain for want of a name.
 * 15: reposts of one text count as one independent source (verification-sources.ts); the backfill
 * stamps each claim's contentHash from its post first, so that count can see it.
 * 16: a figure whose unit is not evidenced in its value or quote is uncertain, not measured in the
 * attribute's unit (unit-policy.ts); an extractor unit the text contradicts fails.
 * 17: a figure that is a program or order fact, a plan or target, wording instead of a figure, or the
 * wider platform's is uncertain, not verified (statement-check.ts); nine of 38 audited verified
 * claims were of these kinds.
 * 18: a class word stored as a system's name ("Droni", from a Hindi headline) no longer counts as
 * naming a system, so Ukrainian "дрони" stopped making 223 claims' evidence "name both" systems
 * (catalog-names.ts); 27 of the 49 audited correct claims that had left verified were held by it.
 * 19: also uncertain: a cost of use ("per shot") filed as a price, procurement, fleet-size and
 * deployment-duration figures, a value that is the tail of a sentence, a bare number for an
 * attribute with no unit, "should be" as a plan. 11 of the 23 audited wrong verified claims.
 * 20: a system named only inside a longer name of the claim's own ("Viper" in "Viper Shield") is
 * not a second system in the identity check; 153 claims were held uncertain for it.
 * 21: multi-sentence anaphora, bullet/table header resolution, passive/spec continuation phrases,
 * and optional contextAnchor support in the identity check.
 * 22: a contextAnchor counts only when it stands before the quoted passage with no sentence between
 * that names another system or shifts the subject, as the antecedent walk requires; before, any
 * sentence of the post naming the system passed, wherever it stood. The extractor now supplies
 * anchors (extraction prompt v10), so the looser rule would have passed figures of other systems.
 * 23: plausibility bounds for dimensions, calibre, engagement/detection/link reach, target altitude
 * and speed, and laser power (auto-correction.ts); about 590 measured claims had no bounds check,
 * among them a "1.135 m" length read as 1 135 m.
 * 24: a quote whose sentence names no system passes identity at confidence 0.5 when the post
 * names this system and no other catalogued one, and no preceding sentence or anchor names another
 * (verification-identity.ts); 1 438 claims were held uncertain as "the post names this one".
 * 25: that pass, the context anchor and the "It ..." chain no longer cross a subject the catalogue
 * cannot see (verification-subject.ts): one brought in unnamed ("A new missile was shown"), a
 * designation it does not hold ("Shahed-238"), or one in the very sentence that names the system.
 * Each occurrence of a repeated quote is read at its own place; the post pass read the first one.
 * 26: a sentence that opens by comparing or by a shift word is a subject shift, also after a
 * bullet, dash, quote, bracket or heading mark: "For comparison, ...", "By contrast, ...",
 * "Unlike ...", "Compared with ...", "Для сравнения, ...", "В отличие от ...". The post path
 * verified "For comparison, the Tyr has a range of 56 km" as the post's system: a name under four
 * letters does not count as another system, and the sentence has no class noun for the subject
 * reader (docs/plans/verifier-paths.md step 0).
 * 27: the statement check holds payments, contract values, production times and delivery years
 * as program figures, and reads plans and targets in Ukrainian and Russian ("планує", "намерены",
 * "скоротити … до"). The post-path sample of 26 verified "advance payment €560 million" (Patriot),
 * "production timeline 18" (Leopard 2A8), "delivery year 2027" (Giraffe 1X) and a FENNEK AIR target.
 * 28: no state changes. Every check names the branch that produced it (`rule`, verification-rules.ts)
 * and every verdict the rule that decided it (`decidedBy`), so a path can be counted and held
 * (docs/plans/verifier-paths.md step 2). The rewrite is for those two fields and for three
 * identity details that now say why the post path refused (a subject shift, a price, a
 * competitor anchor): `state`, `confidence` and `coverage` of every claim are as in 27.
 * 29: a numbered name is found with its word in another Russian or Ukrainian case ("Герани-5" is
 * Geran-5, "Шахеда-136" is Shahed-136; name-key.ts). Only the family name matched before, so such a
 * sentence was rejected or held as being about Geran. The hyphen and the whole number must stand:
 * "Герани-5К" is not Geran-5 and "Герани 5 ноября" is a date.
 * 30: figures of another kind than their attribute are uncertain (statement-check.ts): a number that
 * belongs to a name ("Arrow 4 missile" as four missiles), an ordered or delivered count, one flight's
 * distance or duration as the system's range, satellite navigation named as jammed or missing, a
 * speed limit, the target's speed, a deal's value as a unit price, a cost per flight hour, a range on
 * water filed as one on land. A figure for a micro or mini drone fails under "nano drone".
 * Also 30: "Wing Loong II" no longer matches "Wing Loong III" (name-key.ts).
 * Also 30: a catalogue name the post uses only as a common word ("power", "ahead", Ukrainian "один"
 * for ODIN) names no system (verification-ordinary.ts).
 * Also 30: a name or a "rival" the catalogue does not hold, standing as the subject of a property,
 * and a sentence that names this system only as a target or a measure ("downed 300 Shahed-136",
 * "smaller than the Shahed-136"), take the figure from this system on every pass path
 * (verification-foreign.ts). A system's own name written only as a common word ("за один рейс")
 * vouches for nothing.
 * 31: a figure the sentence gives to something the system carries is uncertain (carried-figure.ts):
 * "The Kestrel K7 carries the MAM-L missile with a range of 8 km" passed as the K7's own range,
 * because the sentence names it. No stored claim changed state by it; it guards the pages the gap
 * search will bring. A value with no figure in it is named as such before a plan is looked for, so
 * the second reader's vote cannot confirm "mid-range" as a range (claim-review.ts).
 * 32: the rules are as in 31. The post is read back with the provider that read its images. Judged again
 * under 31 without it, every figure from an image named a reader with no standing, and the image
 * reader's 18 votes were taken back.
 * 33: three more figures that are no property of the system are uncertain (statement-check.ts), each
 * found confirmed on the pages of the first 40 searches: the limits of a class of drones ("Group 3
 * UAVs having … an operating altitude up to 18,000 ft" as a laser's altitude), the wrong end of
 * a span ("altitudes between 8 and 50 km" as a maximum of 8, or a minimum of 50), and what a part costs as the
 * price of the whole. "Extended Range" names no system (alias-policy.ts).
 * 34: three doubts about whose figure it is that were not there (verification-identity.ts,
 * verification-evidence.ts). A footnote mark no longer glues two sentences together ("2,500 km.15
 * The Shahed-131 ..."). A system's own name in another spelling holds no second system: "Geran 3"
 * and "Молнія-13" named Geran and Molniya beside Geran-3 and Molniya-13. An entry for several
 * models ("Shahed-131/136/238") is no second system where the text names the claim's own. Stricter in one
 * place: a figure after "while that of the G4" is not this system's (verification-foreign.ts). And
 * what a guidance section costs is a part's price.
 * 35: only stricter, five kinds of figure read under the wrong name or attribute. A system that is only
 * the yardstick of its sentence ("Smaller than the Arrow 2, the missile has a range of 2,400 km",
 * "370 km/h, compared to 480 km/h for the Reaper") is not given the other's figure. The missile's own weight
 * and speed are not the launcher's ("Tor-M1's 9M331 missiles have a launch weight of 165 kg"), and a
 * carried figure is held also when its identity was in doubt already, where a reader's vote
 * confirmed it. The shortest range is no range, muzzle velocity is no speed, and "Smart Munitions" names no SMArt.
 * 36: only stricter. A figure of a post about another system that shares the name is uncertain, and no
 * reader's vote confirms it (verification-namesake.ts): the post gives the name to a maker that is not
 * the entry's ("Striker від компанії FlyFocus" under XTEND's STRIKER), has it only inside a longer
 * name ("Ray Systems", "Sea Chaparral"), or calls a missile's name a drone. Six of the 13 wrong
 * among 150 confirmed values read by hand on 2026-12-28 were of this kind.
 * 37: only stricter. Where a sentence gives one range on land and one on water, each figure is held
 * under the other's attribute ("60 km on land and up to 8 km on water" as 8 km on land); before, a sentence
 * that named both was not judged. A flight or combat radius is no range ("flight radius up to 110
 * km"). Three of the 17 wrong among 200 confirmed values read on 2026-12-29.
 * 38: stricter in three places, and in one a refusal becomes a doubt. One flight told as a feat ("a two-way
 * speed of 727 km/h", "flew 1,700 nautical miles") is held beside a capability word too, and for speed and altitude;
 * a planned figure ("a planned range of 400 km") and a billion as a unit's price are held; and no reader's
 * vote confirms any of them, nor `one_flight`, which it had lifted 20 times and 19 of them wrongly. A
 * sentence that names another entry and not this one is uncertain and no longer rejected: 53 of 60 such claims
 * read by hand were this system's own.
 * 39: only stricter. A post that calls the name a craft of another medium, and names the entry's maker
 * nowhere, is about a namesake (verification-namesake.ts): Saildrone's 52-metre vessel Spectre under
 * Kronos Aerospace's jet drone Spectre.
 * 40: the rules are as in 39; the unit reader reads more (claim-source-unit.ts, units.ts). A rate
 * written in words was read as its first word, so "500 kilometres per hour" stood against the km/h
 * the extractor gave, and the claim failed as a unit conflict. A conflict stored before is read again,
 * and stands unless the text now gives the unit the figure was read with.
 */
export const VERIFIER_VERSION = "deterministic-40";

interface CheckInput {
  kind: VerificationKind;
  /** Required, so that a branch cannot be written without a name (verification-rules.ts). */
  rule: VerifierRule;
  verdict: VerificationVerdict;
  applicable: boolean;
  detail?: string;
  confidence?: number;
  evidence?: string;
  sourceId?: string;
  reader?: string;
  at: string;
}

export const check = ({
  kind,
  rule,
  verdict,
  applicable,
  detail,
  confidence,
  evidence,
  sourceId,
  reader,
  at,
}: CheckInput): VerificationCheck => ({
  id: kind,
  kind,
  rule,
  verdict,
  applicable,
  ...(confidence !== undefined ? { confidence } : {}),
  ...(detail ? { detail } : {}),
  ...(evidence ? { evidence: evidence.slice(0, 500) } : {}),
  ...(sourceId ? { sourceId } : {}),
  ...(reader ? { reader } : {}),
  verifierVersion: VERIFIER_VERSION,
  at,
});

/**
 * What a check counts as when a verdict is added up: a pass whose path is held
 * (`VerificationCheck.held`) counts as uncertain, anything else as it says. Every reader of a stored
 * check's verdict that asks "is this check holding the claim back" goes through this.
 */
export const effectiveVerdict = (c: Pick<VerificationCheck, "verdict" | "held">) =>
  c.held && c.verdict === "pass" ? "uncertain" : c.verdict;
