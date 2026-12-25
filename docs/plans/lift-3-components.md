# Plan 3: keep the parts the model reads

Part of the [lift plan](lift-plan.md). Depends on nothing. **Land it first:** the archive is being
read again now, and every post read before this lands loses its parts once more.

**Status 2026-12-25: built. What is left is under "Done when": it needs the app rebuilt and the posts
read again.**

First proof, with the unchanged prompt and the present models, 45 posts (5 behind stored parts that
name a maker or a designation, 40 drawn among those that name electronics or an engine maker): 43
answered. They listed 52 parts, of which the old schema kept 2 and the new one 45, each with a quote
that is in its post. The other 7 were bare strings without a quote. Read by hand on 41 distinct parts: 16 name a
part ("DLE60", "General Electric F110 turbofan"), 11 are real but general ("batteries",
"flight-control systems"), and 14 are features of the airframe, the launcher or something else
("auxiliary intake", "elevating structure", decoys the report says it cannot fire). 27 of 41 is over
half and the features do not dominate, so no category is cut. The supply-chain page lists a general
part only when two systems have it. Only 4 of the 45 say who makes the part in a field of its own;
point 8 is what would change that. The same replies lost 17 of 95 events for the name of the quote's
field, and lose none now.

What differs from the points below:

- A row keeps the other posts that state the same part (up to five), so taking one post back does not
  take a part another post still states. Two named makers of one part are two rows.
- Words that only say "engine" are left out of the key, so "Engine / motor, R500", "Turbojet engine
  R500" and "R-500" are one part. "R500UR" is another.
- A part stored without its post is known by its quote.
- A post read again keeps an earlier part, payload or sensor when the new reading is about the same
  system, lists none of that kind for any system, and the post still holds the quote. Two readings of
  one post differ, and an empty list is no word against a warhead. One now filed on another system is
  moved. The cost: a wrong one goes only when a later reading lists something of its kind.
- The repair takes 14 stored parts off 13 entries, all the aircraft's own name, class or builder.
  "Powered by SPARTAN" and makers such as Rolls-Royce stand.
- 64 of 2,542 posts are read again under point 7, but the sync sees the newest 3,000 posts and only 54
  of the 64 were among them on 2026-12-25. The number falls for as long as the app is not rebuilt.

Added on the same day, after a review of the supply-chain page. "Shared across sides" now needs a report
behind the part on both sides: 12 of the 64 stored parts come from the starting data
(`src/entities/drone/seed.ts`), which names no source, and the flag on "Motors 2807" rested on two of
them. They are marked "no source" and stay. Features of the airframe without a maker (radomes, weapons
bays, intakes, nozzles, refuelling probes) are listed apart on the page and stay on the entry.

## Problem

`SupplyComponentSchema` in `src/shared/contracts/extraction.schema.ts` requires `part`. The prompt
never names the fields of `components[]`, so the model answers with `name`, and its quote as `quote`
or `evidenceQuote`. `lenientArray` then drops each item without a word.

Six archived posts, run through the present model on 2026-12-23: 4 gave parts, 26 in all, and none
had `part`. (The other 2 timed out.) With the fields named in the prompt, the parts came back with
`part`. In the archive, 34 of 22,682 readings hold any part, and all but 6 of those hold only the
engine rule's; about 600 hold sensors and 800 payloads, whose schemas ask for `name`.

What is stored now is 48 parts on 28 in-scope entries, many from the rule for engines
(`src/shared/infra/heuristics/extractors/observations.ts`) and wrong: "Large Long Endurance",
"Molniya-13", "UAV".

**A part never goes away.** When a post is read again, `retract` in
`src/shared/infra/ingest/retraction.ts` takes back its figures, activity and events, but not its
parts, payloads or sensors. 23 of the 48 parts do not even say which post they came from.

## Change

1. **Accept what the model says.** A preprocess on `SupplyComponentSchema`: `name` or `component`
   becomes `part`, `quote` or `evidenceQuote` becomes `evidence`. Do the quote for payloads, sensors
   and events too if the replay shows the same loss there. The prompt's text, version and hash stay,
   and `PIPELINE_VERSION` is not raised, so nothing more in the archive becomes stale.
2. **Require the quote for parts.** `brakeObservations`
   (`src/shared/infra/ingest/evidence-brake.ts`) lets one without a quote pass. Every part must have
   one that is in the post. A stored part does not say whether a model or a rule read it, so the
   demand is the same for both; the engine rule's parts carry one already.
3. **Take parts back.** `retract` also removes parts, payloads and sensors by `sourceId`, except those
   marked `kept` by an analyst. Without this a wrong part stays for ever, and plan 2's undo leaves
   parts behind.
4. **Count what is dropped.** Log how many array items each reading loses to the schema, by array.
   This fault stood unseen because nothing counted it.
5. **The engine rule.** Drop a match that is a class phrase or the name of a catalogued system. `main`
   has the check for display since 2026-12-23 (`isNamedPart` in the file named-part.ts); use it here
   too. The rows already stored go through the catalogue repair
   (`src/shared/infra/ingest/repair-catalog.ts`), as counts of weapons filed as payloads did, with
   its ledger event and undo.
6. **One part, one row.** `componentKey` in `src/entities/drone/merge-intelligence.ts` makes a row per
   spelling, and a different one from `src/entities/drone/supply-pivot.ts`. Use one key: part and
   model, folded.
7. **Read again only what the sweep has passed.** The sweep reaches the older posts by itself: about
   12,100 of 13,400 are from an earlier version, and some 50 to 100 are read an hour. Hand back only
   posts already read at the present version that name electronics or an engine maker, with
   `reanalyze: true`, 25 a run, while the live queue is empty. In the whole archive that is 67 to 422
   posts depending on the wording, so here it is some tens at most.
8. At the next prompt version made for another reason, name the fields there.

No new loop or switch: a part has a quote, a source post, and after point 3 a way back.

## First proof

Replay the six posts with the unchanged prompt and the new schema, then 40 posts that name electronics
or an engine maker. Read every part kept.

**Stop:** fewer than half of the kept rows are real parts with a right quote. Many of the 48 stored
rows are airframe features such as radomes; if those dominate, limit the kept categories to
electronics, engines, sensors and links, and measure once more.

## Done when

The posts in point 7 are read again, the supply-chain page shows the rows with maker and country where
stated, a post read twice does not leave its old parts behind, and the drop count is on the Operations
page.

This does not make the hub a source on supply chains. It shows what our own posts say. A better source
is a decision of its own; none we looked at was both open and allowed.
