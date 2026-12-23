# Lift plan: what to do next, and in which order

Written 2026-12-23 from the live database, the code and small tests, by two sessions that reviewed
each other's proposals. Counts are from about 01:00 UTC that day. Delete this folder when the plans
are done or dropped (AGENTS.md, "Working here").

**The catalogue lacks figures mainly because the loop that should look for them has never searched,
not because the sources lack them.** For 22 of 33 real systems without a figure, a clear one was on
the open web (67 %, 50 to 80; read mostly from search summaries). Two smaller faults hide work
already done: parts are read and then thrown away, and loops that achieve nothing raise no alarm.

## The plans, in order

| #   | Plan                                                                 | Why now                                                                                                               | Size   | First proof                           |
| --- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------- |
| 1   | [Figures of something the system carries](lift-1-carried-figures.md) | The verifier confirms "carries the missile with a range of 8 km" as the drone's range. Product pages are full of that | small  | verifier diff over stored claims      |
| 2   | [Gap search that searches](lift-2-gap-search.md)                     | 28 of 28 runs in 7 days skipped, and the figure picker finds 0 targets                                                | medium | 40 searches, every stored figure read |
| 3   | [Keep the parts the model reads](lift-3-components.md)               | 26 parts read from 4 posts in a test, 0 kept                                                                          | small  | replay of archived posts              |
| 4   | [What is this entry](lift-4-entry-kind.md)                           | 1,218 of 1,530 entries have no scope; "POWER" and "Ukrinform" are entries                                             | medium | two readers, acting on nothing        |
| 5   | [A loop that did nothing says so](lift-5-silent-loops.md)            | Six jobs are idle or cut short; two of them report `ok`, none raises an alarm                                         | small  | two known empty runs show as alerts   |

Dependencies: 1 before 2 is switched on. 3 and 5 depend on nothing and can go at any time. 2 starts
with entries that already have a scope (106 of its 675 targets), so it does not wait for 4; the
other 569 do better after 4, because the most reported ones are often not systems.

Each plan is one branch and one merge, by the routine in AGENTS.md. Stop a plan when its stop rule is
met and write the number here.

## What only the owner can do

1. **A search provider for plan 2.** A Brave key (`BRAVE_SEARCH_API_KEY`; about 1,200 searches a
   month at the present cap, priced at $5 per 1,000 with a $5 monthly credit when read) or a
   SearXNG container (`SEARXNG_URL`; free, but the engines behind it may block it, untested).
   Recommended: Brave. Without one of them plan 2 stops after its code.
2. **Whether two model readers may set scope and retire an entry** (plan 4). Today a model's reading
   decides an identity question only in the duplicate jury (skill `autonomy-change`).
3. **A contact for Wikidata** (`WIKIDATA_USER_AGENT`), an address the owner is willing to send.
   Without it the limit is about 10 calls a minute against 200.
4. **Somewhere for alarms to go** (`NOTIFY_WEBHOOK_URL`, `HEARTBEAT_URL`). Both are unset, so an
   alert is seen only by someone who opens the page.

## What to expect

Measured with `scripts/scoreboard.ts`, the same way before and after.

|                                          | Now                 | After, if the proofs hold                                                 |
| ---------------------------------------- | ------------------- | ------------------------------------------------------------------------- |
| Systems with a confirmed headline figure | 326 of 1,428 (23 %) | roughly 375 to 475 (26 to 33 %)                                           |
| Systems with only unconfirmed ones       | 155                 | more; the plan 2 rule sends lone outlets here on purpose                  |
| In-scope entries with a stored part      | 28                  | see plan 3; about 126 processed posts name electronics or an engine maker |
| Entries with a scope                     | 312 of 1,530        | set by the readers' control results; not estimated                        |

The first range is a guess with a stated basis: 675 entries were reported in the last 60 days and
lack a confirmed headline figure; about 80 % are real systems, about two thirds of those have a
figure online, and we assume 40 to 60 % of pages survive the pipeline. Fewer end up confirmed, since
19 of the 33 systems had two outlets. Plan 2's first 40 searches replace the guess.

50 % confirmed is not a target. Many entries should never have a figure, and removing non-systems
raises the share without teaching anyone anything: always report the count beside the percentage.

## The status assessment we checked (Lovable, 2026-12-22)

| It said                                         | Verdict                  | What we found                                                                                                                                                                           |
| ----------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 80 to 85 % autonomous                           | cannot be checked        | The loops exist and run; several change nothing (plan 5)                                                                                                                                |
| Too few open sources is the main obstacle       | half right               | Figures are missing, but gap search never ran                                                                                                                                           |
| 265 systems (19 %) confirmed                    | outdated                 | 326 of 1,428 (23 %)                                                                                                                                                                     |
| 79 % of figures read right                      | outdated                 | That was verifier 16 (157 of 196). The verifier is now version 30; of audited claims still confirmed, 322 of 344 (94 %) are right, which flatters it since it was fixed on those errors |
| Datasheets would give over 50 %                 | unsupported              | A maker's page had the figure for 7 of 33 systems                                                                                                                                       |
| The owner must soon decide on the second reader | not yet                  | 0 real-error control answers are stored                                                                                                                                                 |
| Incident reading is off                         | wrong                    | On since 2026-12-22 20:03; 257 posts read, 202 incidents                                                                                                                                |
| Wikidata gives independent answers              | not in effect            | 0 external answers; every run was cut short by the rate limit                                                                                                                           |
| Components 2 out of 10                          | right score, wrong cause | The model reads parts; the schema drops them (plan 3)                                                                                                                                   |

The other scores have no stated scale, so there is nothing to check them against.

## Considered and left out

- **Reading headline claims first in the second reader.** Tried and reverted: 286 against 288
  systems after 3 hours, 301 against 299 after 6.
- **A loop of its own for Wikipedia.** Of 150 random entries without a figure 21 got one, about 15
  for the right system. It becomes one search result among others in plan 2.
- **A loop per maker's site.** Search reached the makers' pages that had a figure.
- **War & Sanctions, Conflict Armament Research, GeoConfirmed, ACLED.** The first answers automated
  requests with 403, the second grants no reuse, the third's robots file refuses AI agents, the
  fourth's licence is restrictive.
- **Measuring incident placement.** Worth doing later (VIINA is open, daily and states its
  precision), but it adds no data. AGENTS.md open item 8 stays open.
- **Raising the second reader's ceiling.** It was reached on 2026-12-22, but only about 34 systems
  wait for a vote. Look again if it is reached three days running after plan 2.
- **A new extraction prompt now.** It makes the archive stale: 12,660 posts at about 3,700 weighted
  output tokens each is about 47M, three quarters of the account's 62.5M week.
