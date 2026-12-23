# Plan 5: a loop that did nothing says so

Part of the [lift plan](lift-plan.md). Depends on nothing.

## Problem

A system without a person in it must notice when a part of it has stopped. Seen in the last 7 days:

| Job                                                               | What happened                                              | What it said        |
| ----------------------------------------------------------------- | ---------------------------------------------------------- | ------------------- |
| `sources:gaps`                                                    | never searched                                             | skipped, 28 of 28   |
| `evaluation:external`                                             | about 9 of 250 searches, then rate limited; 0 answers ever | `ok`                |
| `evaluation:probes`                                               | 0 posts on 2026-12-22, provider out                        | `ok`                |
| `identity:review`                                                 | daily token ceiling                                        | skipped, 537 times  |
| `spec-keys:review`                                                | paused itself, 14 of its last 20 mappings taken back       | paused, with no end |
| `media:review`                                                    | no image model has answered                                | skipped             |
| Ten sources, among them Wild Hornets, ASTRA, Frontelligence, DSCA | about 2,000 polls each in 30 days, 0 items                 | nothing             |

The alarms that do fire reach nobody: `NOTIFY_WEBHOOK_URL` and `HEARTBEAT_URL` are unset.

## Change

1. **Outcomes tell the truth.** In `src/shared/infra/task-outcomes-checks.server.ts` and
   `src/shared/infra/task-outcomes-sources.server.ts`: a run that had work, and finished none or was
   cut short, is `alert` with the reason first. `probeOutcome` is `ok` today at 0 posts and 0
   failures; `evaluation:external` uses `ranOutcome`, which knows only whether it ran.
2. **Idle too long.** One nightly check over `task_runs`: a job that is switched on and has had no
   productive run in 7 days is one alert, "gap search has not searched since …: no provider". One rule
   for all jobs, not one per job. A job with nothing to do is not idle: it must say so in its outcome.
3. **Dead sources.** A source with no item in 14 days of polling is polled once a day instead of about
   70 times, is marked on the Sources page, and returns to normal by itself on its first item. An
   automatic pause of a whole class of sources is not part of this.
4. **DSCA.** Its feed is gone; the notices are now at
   `https://www.state.gov/arms-sales-congressional-notifications/` (a page, no feed; robots asks for 5
   seconds between requests). Point the source there with the present web adapter if it copes,
   otherwise remove the source.
5. **Wikidata.** Ask for names in batches with one query, and stop at the first 429 with an `alert`.
   Set the contact when the owner gives one.
6. **`spec-keys:review`.** Let its pause end when the rule that was reversed has changed, or turn the
   job off and say so in `SCHEDULED_TASKS`. Decide by reading the 14 reversals.

No new page. The alerts go where alerts go today.

## First proof

Run the changed outcome functions over the stored runs of the last 7 days. Probes on 2026-12-22 and
each external run must come out as `alert`, and `sources:gaps` as idle.

**Stop:**

- Point 2: if it would have raised more than 5 separate alerts in those 7 days, narrow it. An alarm
  that always sounds is no alarm.
- Point 5: if batches give fewer than 5 matches in 100 names, or 0 answers after a week, switch
  `external_answers` off.

## Done when

Every job in the table either works, is off, or shows an alert; and the owner has chosen where alarms
go, or said that the page is enough.
