# Plan 3: keep the parts the model reads

Part of the [lift plan](lift-plan.md). Depends on nothing.

## Problem

`SupplyComponentSchema` in `src/shared/contracts/extraction.schema.ts` requires `part`. The prompt
never names the fields of `components[]`, so the model answers with `name`, and its quote as `quote`
or `evidenceQuote`. `lenientArray` then drops each item without a word.

Six archived posts, run through the present model on 2026-12-23: 4 gave parts, 26 in all, and none
had `part`. (The other 2 timed out.) With the fields named in the prompt, the parts came back with
`part`. In the archive, 17 of 22,689 readings hold a part from a model; about 600 hold sensors and 800
payloads, whose schemas ask for `name`.

What is stored now is 48 parts on 28 in-scope entries, many from the rule for engines
(`src/shared/infra/heuristics/extractors/observations.ts`) and wrong: "Large Long Endurance",
"Molniya-13".

## Change

1. **Accept what the model says.** A preprocess on `SupplyComponentSchema`: `name` or `component`
   becomes `part`, `quote` or `evidenceQuote` becomes `evidence`. Do the quote for payloads, sensors
   and events too if the replay shows the same loss there. The prompt's text, version and hash stay,
   so nothing in the archive becomes stale.
2. **Require the quote for parts.** `brakeObservations`
   (`src/shared/infra/ingest/evidence-brake.ts`) lets one without a quote pass. A part read by a model
   must have one that is in the post.
3. **Count what is dropped.** Log how many array items each reading loses to the schema, by array.
   This fault stood unseen because nothing counted it.
4. **The engine rule.** Drop a match that is a class phrase or the name of a catalogued system.
5. **One part, one row.** `componentKey` in `src/entities/drone/merge-intelligence.ts` makes a row per
   spelling, and a different one from `src/entities/drone/supply-pivot.ts`. Use one key: part and
   model, folded.
6. **Read again only what names parts.** Hand back processed posts that name electronics or an engine
   maker with `reanalyze: true`, 25 a run, while the live queue is empty. A narrow wording gives 126
   posts and a wide one 422; start with the narrow one (about 0.5M weighted output tokens).
7. At the next prompt version made for another reason, name the fields there.

Parts have a quote, a source post and go when the post is read again, so the present way back holds.
No new loop or switch.

## First proof

Replay the six posts with the unchanged prompt and the new schema, then 40 of the 126. Read every part
kept.

**Stop:** fewer than half of the kept rows are real parts with a right quote. Many of the 48 stored
rows are airframe features such as radomes; if those dominate, limit the kept categories to
electronics, engines, sensors and links, and measure once more.

## Done when

The 126 posts are read again, the supply-chain page shows the rows with maker and country where
stated, and the drop count is on the Operations page.

This does not make the hub a source on supply chains. It shows what our own posts say. A better source
is a decision of its own; none we looked at was both open and allowed.
