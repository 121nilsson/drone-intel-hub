# Plan 5: a loop that did nothing says so

Part of the [lift plan](lift-plan.md). Depends on nothing.

## Problem

A system without a person in it must notice when a part of it has stopped. Seen in the last 7 days:

| Job                                                               | What happened                                              | What it said                |
| ----------------------------------------------------------------- | ---------------------------------------------------------- | --------------------------- |
| `sources:gaps`                                                    | never searched                                             | skipped, 28 of 28           |
| `evaluation:external`                                             | about 9 of 250 searches, then rate limited; 0 answers ever | `ok`                        |
| `evaluation:probes`                                               | 0 posts once on 2026-12-22 and twice on 2026-12-20         | `ok`                        |
| `media:review`                                                    | no image model has answered                                | skipped 5 times, `ok` twice |
| Ten sources, among them Wild Hornets, ASTRA, Frontelligence, DSCA | about 2,000 polls each in 30 days, 0 items                 | nothing                     |

Two that look idle are not faults. `spec-keys:review` is paused because 14 of its last 20 mappings were
taken back; that is the brake working, it starts again by itself 7 days after the newest reversal, and
the pause raises an alert. `identity:review` waits when its share of the day's output is used, which also has an alert.

**An `alert` run reaches nobody.** The alerts in `src/entities/ops/notable.ts` go to the Operations
page, the feed at /feed.xml and the webhook, but `readJobs` in
`src/shared/infra/notify/notable.server.ts` hands them only runs that `failed` or are late. A job that
ends `alert` counts as well (only `sources:sync` is read for it). And `NOTIFY_WEBHOOK_URL` and
`HEARTBEAT_URL` are unset.

## Change

1. **Outcomes tell the truth.** In `src/shared/infra/task-outcomes-checks.server.ts` and
   `src/shared/infra/task-outcomes-sources.server.ts`: a run that had work, and finished none or was
   cut short, is `alert` with the reason first. `probeOutcome` is `ok` today at 0 posts and 0
   failures; `evaluation:external` uses `ranOutcome`, which knows only whether it ran; `media:review`
   is `ok` with nothing reviewed.
2. **Idle too long.** One more alert in `src/entities/ops/notable.ts`, beside "failing" and
   "overdue": a job that is switched on and has had no productive run in 7 days, "gap search has not
   searched since …: no provider". `alert` and `skipped` runs are not productive. One rule for all
   jobs, not one per job. A job with nothing to do is not idle: it must say so in its outcome. A pause
   and a ceiling have their own alerts and are left out. `readJobs` reads only recent runs, so read
   the newest productive run per job for this.
3. **Dead sources.** A source with no item in 14 days of polling is polled once a day instead of about
   70 times, is marked on the Sources page, and returns to normal by itself on its first item. An
   automatic pause of a whole class of sources is not part of this.
4. **DSCA.** Its feed is gone; the notices are now at
   `https://www.state.gov/arms-sales-congressional-notifications/`, a page without a feed. That page
   and its robots file answered 403 to a plain client on 2026-12-23. Try it once with the present web
   adapter; if it is refused, remove the source.
5. **Wikidata.** The search takes one name a call (`wbsearchentities`). Ask for many names in one
   query instead, as `src/shared/infra/wikipedia/server.ts` does, and stop at the first 429 with an
   `alert`. Set the contact when the owner gives one.

No new page. The alerts go where alerts go today.

## First proof

Run the changed outcome functions and the idle rule over the stored runs of the last 7 days. The three
empty probe runs and each external run must come out as `alert`, and `sources:gaps` as idle.

**Stop:**

- Point 2: if it would have raised more than 5 separate alerts in those 7 days, narrow it. An alarm
  that always sounds is no alarm.
- Point 5: if batches give fewer than 5 matches in 100 names, or 0 answers after a week, switch
  `external_answers` off.

## Done when

Every job in the table either works, is off, or shows an alert on the Operations page and in the feed;
and the owner has chosen where alarms go, or said that the page is enough.
