# Plan 2: gap search that searches

Part of the [lift plan](lift-plan.md). The largest effect. Switch it on after
[plan 1](lift-1-carried-figures.md). The search provider is our own SearXNG container.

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
   its latest claim (`collectionTargets` gets no posts today; `runGapCollection` has them). Posts this
   loop stored do not count, or it would keep its own targets alive. "Confirmed headline figure" is
   what the scoreboard counts: `headlineMeasures` in the file headline-count.ts, on `main` since
   2026-12-23. Dry run that day: 675 entries, 106 with a scope; 709 and 107 a few hours later with
   the scoreboard's rule.
2. **In what order.** First entries with scope `unmanned` or `counter_uas`, then the rest; within
   each, by number of outlets, then posts, again without this loop's own. Without the scope first, the
   top of the list is "Patriot", "Contra", "AHEAD" and "POWER". Drop the class-share rule.
3. **Which figure.** The first in `HEADLINE_ORDER_BY_KIND` (`src/entities/drone/headline-figure.ts`)
   for what the entry is. Put the maker's name in the query when it is known. A target's id is tied to
   `KEY_FIGURES` today, so its key and its yield change with this.
4. **What counts as filled.** `gapYield` calls a search filled when the entry has any claim of that
   kind, also an old, unconfirmed or rejected one, and slots are shared out by that. Change it for
   `missing_figure`: filled means a headline claim, not rejected, from a post that this search stored.
5. **Slots.** Half of each run's slots go to `missing_figure` while it has targets; `kindRates` shares
   out the rest as today.
6. **What a searched page may confirm.** A search engine's result can be written to be found, so it
   is not a witness on its own. A figure is `unconfirmed`, whatever the verifier or the second reader
   says, when its post is gap-collected and its outlet is known only that way (`gapOutletKeys` in
   `src/entities/dispatch/gap-collected.ts`), until
   - an independent outlet **that we also know from ordinary collection** states the same figure
     (`independentVoices` in `src/entities/drone/verification-sources.ts`, in its witness role), or
   - the page is on the site of a maker we already have as a source (21 of 98 sources are).

   Two outlets that are both known only from our searches do not confirm each other. A page on the
   site of an outlet we already collect confirms as any other post.

   The figure is shown at once, marked unconfirmed. The mark must be on the claim, since `claimGrade`
   sees no posts. Build it as the held mark in `src/entities/drone/verification-held.ts` is built: set
   and taken off in the hourly verification run, also for claims that run would otherwise skip as
   settled. `claimGrade` reads it before the line that confirms an applied unit correction. The count
   of sources on a claim takes no role, so the witnesses need a count of their own.

7. **Siblings.** For the same posts, a figure passed only by `identity.post` is `uncertain`. The page
   must name the system in the figure's sentence, or in the heading or sentence it leans on
   (`identity.antecedent`, which is how a maker's table of figures passes).
8. **Undo.** A Ledger undo per search. Today there is none: `gap_searched` is written as not
   reversible. It takes back what each stored post gave the catalogue, sets the posts aside, and rests
   the target. The code that takes a reading back is private to `stageReanalysis`
   (`src/shared/infra/ingest/retraction.ts`); expose it, and follow the undo of merges in
   `src/shared/infra/ingest/undo-merge.ts`. It covers claims, activity and events only until
   [plan 3](lift-3-components.md) adds parts, payloads and sensors.

Existing brakes stay: 40 searches a day (`GAP_DAILY_SEARCHES`), 10 targets a run, 3 pages a target,
the guarded fetch, the relevance gate and the switch `gap_collection`. Add one: the kind
`missing_figure` stops itself when more than 10 % of its last 40 decided searches were undone or had
their figures rejected afterwards.

Cost at the cap: up to 120 posts a day at about 3,700 weighted output tokens, some 3M of 62.5M a week.
Pace: half the slots is about 20 systems a day, so all the targets take about five weeks.

## First proof

1. Without a provider: print the first 60 targets and read them. Go on if at least 45 are real
   systems.
2. With one: 40 searches on scoped entries. Read every figure stored, against its page. Count how many
   systems gain a figure, how many of those are confirmed under point 6, and how many are another
   system's or a carried thing's (what plan 1 is for).

**Stop:** fewer than 8 of the 40 systems gain a right figure (about 13 are expected), or more than a
quarter of the stored figures are wrong, or more than 2 wrong ones are confirmed. In the first case try
other engines in `docker/searxng/settings.yml` once. In the others, fix the path that let them
through before any more searches.

## Shown in the UI

In the gap panel on the Sources page (`src/features/sources/gap-collection-panel.tsx`): searches,
pages stored, systems that gained a figure, how many of those are confirmed and how many were taken
back. The dossier says "found by our own search" on such a claim.

## Done when

The loop has run for 7 days with the switch on (about 140 systems searched for), the scoreboard shows
the change, and the expectation in the lift plan is replaced by the measured number.
