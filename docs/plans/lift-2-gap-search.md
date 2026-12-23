# Plan 2: gap search that searches

Part of the [lift plan](lift-plan.md). The largest effect. Switch it on after
[plan 1](lift-1-carried-figures.md). Needs the owner's search provider.

## Problem

`sources:gaps` has never stored a post. Two causes, either one enough:

- **No provider.** 28 of 28 runs in 7 days were skipped with "no search provider configured".
- **No targets.** `missingFigureTargets` in `src/entities/drone/collection-gaps.ts` returns 0 on live
  data. It asks only for a figure that half of the class has (`MIN_CLASS_SHARE`), and the best is
  range for air systems at 48 %. It also dates an entry by its claims (`lastReported`), so the 638
  entries without a claim can never qualify.

Three other kinds have plenty of targets (414 scope, 578 new-name, 254 propulsion, before resting) and
would take most of the slots once a provider exists.

## Change

1. **Who is searched for.** An entry that is not merged, retired, a family or scope `other`, has no
   confirmed headline figure, and was in a post in the last 60 days. Date it by its latest post, not
   its latest claim. Dry run on 2026-12-23: 675 entries, 106 with a scope.
2. **In what order.** First entries with scope `unmanned` or `counter_uas`, then the rest; within
   each, by number of outlets, then posts. Without the scope first, the top of the list is "Droni",
   "Contra", "AHEAD" and "POWER". Drop the class-share rule.
3. **Which figure.** The first in `HEADLINE_ORDER_BY_KIND` (`src/entities/drone/headline-figure.ts`)
   for what the entry is. Put the maker's name in the query when it is known.
4. **Slots.** Half of each run's slots go to `missing_figure` while it has targets; `kindRates` shares
   out the rest as today.
5. **What a searched page may confirm.** A search engine's result can be written to be found, so it
   is not a witness on its own. Follow what `fromImage` does in `src/entities/drone/claim-review.ts`:
   a figure is `unconfirmed`, whatever the verifier or the second reader says, when its post is
   gap-collected and its outlet is known only that way (`gapOutletKeys` in
   `src/entities/dispatch/gap-collected.ts`), until
   - an independent outlet states the same figure (`independentVoices` in
     `src/entities/drone/verification-sources.ts`), or
   - the page is on the site of a maker we already have as a source.

   The figure is shown at once, marked unconfirmed. The mark must be on the claim, since `claimGrade`
   sees no posts; set it in the hourly verification run and take it off there when the reason ends.

6. **Siblings.** For the same posts, a figure passed only by `identity.post` or `identity.antecedent`
   is `uncertain`. The page must name the system in the figure's sentence or heading.
7. **Undo.** A Ledger undo per search: it takes back the posts that search stored through
   `retractContribution`, and rests the target. Today there is none.

Existing brakes stay: 40 searches a day (`GAP_DAILY_SEARCHES`), 10 targets a run, 3 pages a target,
the guarded fetch, the relevance gate and the switch `gap_collection`. Add one: the kind
`missing_figure` stops itself when more than 10 % of its last 40 decided searches were undone or had
their figures rejected afterwards.

Cost at the cap: up to 120 posts a day at about 3,700 weighted output tokens, some 3M of 62.5M a week.

## First proof

1. Without a provider: print the first 60 targets and read them. Go on if at least 45 are real
   systems.
2. With one: 40 searches on scoped entries. Read every figure stored, against its page.

**Stop:** fewer than 8 of the 40 systems gain a right figure, or more than 2 wrong figures are
confirmed. In the first case try the other provider once. In the second, fix the path that let them
through before any more searches.

## Shown in the UI

On the Autonomy page beside the loop: searches, pages stored, systems that gained a figure, how many
of those are confirmed and how many were taken back. The dossier says "found by our own search" on
such a claim.

## Done when

The loop has run for 7 days with the switch on, the scoreboard shows the change, and the expectation
in the lift plan is replaced by the measured number.
