# Lift plan: what to do next, and in which order

Written 2026-12-23 from the live database, the code and small tests, by two sessions that reviewed
each other's proposals, then checked and corrected by a third. Counts are from about 01:00 UTC that
day unless they say otherwise. Delete this folder when the plans are done or dropped (AGENTS.md,
"Working here").

**Status 2026-12-25: all five plans are built and running.** What is left: the second half of plan 2's
proof, its point 9 (makers' own sites), and a week of operation for plans 2 and 4. Among the systems
known to be unmanned or counter-drone, 89 of 216 (41 %) have a confirmed headline figure.

**The catalogue lacks figures mainly because the loop that should look for them has never searched,
not because the sources lack them.** For 22 of 33 real systems without a figure, a clear one was on
the open web (67 %, 50 to 80; read mostly from search summaries). Two smaller faults hide work
already done: parts are read and then thrown away, and loops that achieve nothing raise no alarm.

## The plans, in order

| Order | Plan                                                | Why now                                                                                                                                                                                                                         | Size   | First proof                                                   |
| ----- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------- |
| Done  | 3. Keep the parts the model reads                   | Built 2026-12-25: 45 of 52 parts kept in a replay of 43 posts, 2 before. In operation 251 parts on 77 entries; the posts that had lost theirs are read again, all but one                                                       | small  | replay of archived posts                                      |
| Built | 1. Figures of something the system carries          | Built 2026-12-25: 10 confirmed figures taken back in 4,562 stored claims, all read and wrong; 40 known answers added                                                                                                            | small  | constructed cases, and a diff over stored claims for the cost |
| Built | [2. Gap search that searches](lift-2-gap-search.md) | Built 2026-12-25 and switched on. The first 40 searches brought 63 pages; 7 of 20 figure searches found the range asked for. Six wrong figures were confirmed, so the checks that passed them were fixed before the next search | medium | 40 figure searches, every stored figure read: half done       |
| Built | [4. What is this entry](lift-4-entry-kind.md)       | Built 2026-12-25 and switched on. Votes earned for `counter_uas` and `not a system`; the first two decisions are right                                                                                                          | medium | enough outside controls, then two readers acting on nothing   |
| Built | 5. A loop that did nothing says so                  | Built 2026-12-25: a run that finished nothing is an alert, a job idle for a week is one, and Wikidata is searched in batches                                                                                                    | small  | known empty runs show as alerts                               |

Dependencies: 1 before 2 is switched on, and 3 before 2, since the undo of a search needs parts to be
removable. 5 depends on nothing. 2 starts with entries that already have a scope (106 of its 675
targets), so it does not wait for 4; the other 569 do better after 4, because the most reported ones
are often not systems. 4 is measured after 2 has run, since 2 also finds second sources for scopes.
Build on `main` as of 03:17 UTC on 2026-12-23 or later: it has the counting rule and the name check
that plans 2 and 3 use.

Each plan is one branch and one merge, by the routine in AGENTS.md. Stop a plan when its stop rule is
met and write the number here.

## What only the owner can do

1. **A search provider for plan 2: decided 2026-12-23.** Our own SearXNG container (service
   `searxng` in `docker-compose.yml`, `SEARXNG_URL`), because it is free; the owner ruled out Brave's
   paid API. Tried the same day on 25 targets, 13 the loop would pick and 12 systems without a
   confirmed figure: every search was answered, and for 21 of them at least one of the first three
   pages passed the loop's text, relevance and name checks (42 of 75 pages). Nobody read whether
   those pages hold the figure. Three engines gave the answers: Keenable, Yahoo and Google's custom search.
2. **Whether two model readers may set scope and retire an entry** (plan 4): **decided 2026-12-25, yes.**
   Two readers from different model families, each with a vote earned on controls, must agree. The
   other place where a model's reading decides an identity question is the duplicate jury (skill
   `autonomy-change`).
3. **A contact for Wikidata** (`WIKIDATA_USER_AGENT`), an address the owner is willing to send.
   Without it the limit is about 10 calls a minute against 200.
4. **Somewhere for alarms to go** (`NOTIFY_WEBHOOK_URL`, `HEARTBEAT_URL`). Both are unset, so an
   alert is seen only by someone who opens the page or follows the feed.

## What to expect

Measured with `scripts/scoreboard.ts`, the same way before and after.

|                                                  | Before, 2026-12-23                         | After                                                                                           |
| ------------------------------------------------ | ------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Systems with a confirmed headline figure         | 326 of 1,428 (23 %); 337 of 1,451 at 07:00 | 363 of 1,526 (24 %) on 2026-12-25 at 07:00                                                      |
| Systems with a headline figure, confirmed or not | 483 of 1,451 at 07:00                      | 529 of 1,526 on 2026-12-25; about 125 to 190 more than at the start were expected in five weeks |
| In-scope entries with a stored part              | 28, with 48 parts                          | 67, with 222 parts, on 2026-12-25                                                               |
| Entries with a scope                             | 312 of 1,530                               | 332 of 1,642 on 2026-12-25; the readers had run four times                                      |

The range is a guess with a stated basis: 675 entries were reported in the last 60 days and lack a
confirmed headline figure, and about 89 of them already show an unconfirmed one. Of the rest about
80 % are real systems, about two thirds of those have a figure online, and we assume 40 to 60 % of
pages survive the pipeline. How many end up confirmed cannot be
derived from the web test: 19 of its 33 systems had two outlets, but plan 2 asks that one of them is
an outlet we already know, or the maker, and the test did not record that. Plan 1 first lowers the
count by three or four systems whose confirmed figure is wrong.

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
| The owner must soon decide on the second reader | not yet                  | 0 real-error control answers were stored at 01:00; 25 at 07:00, none of them supported, which bounds the rate at about 11 %                                                             |
| Incident reading is off                         | wrong                    | On since 2026-12-22 20:03; 257 posts read and 202 incidents at 01:00, 702 and 630 at 07:00                                                                                              |
| Wikidata gives independent answers              | not in effect            | 0 external answers; every run was cut short by the rate limit                                                                                                                           |
| Components 2 out of 10                          | right score, wrong cause | The model reads parts; the schema drops them (plan 3)                                                                                                                                   |

The other scores have no stated scale, so there is nothing to check them against.

## Considered and left out

- **Reading headline claims first in the second reader.** Tried and reverted: 286 against 288
  systems after 3 hours, 301 against 299 after 6.
- **A loop of its own for Wikipedia.** Of 150 random entries without a figure 21 got one, about 15
  for the right system. It becomes one search result among others in plan 2.
- **A loop per maker's site.** Search reached the makers' pages that had a figure. Plan 2 searches a
  maker's site first instead (its point 9), without a loop of its own.
- **War & Sanctions, Conflict Armament Research, GeoConfirmed, ACLED.** The first answers automated
  requests with 403, the second grants no reuse, the third's robots file refuses AI agents, the
  fourth's licence is restrictive.
- **Measuring incident placement.** Worth doing later (VIINA is open, daily and states its
  precision), but it adds no data. AGENTS.md open item 8 stays open.
- **Raising the second reader's ceiling.** It was reached on 2026-12-22, but only about 34 systems
  wait for a vote. Look again if it is reached three days running after plan 2.
- **A new extraction prompt now.** About 12,100 of 13,400 posts are already from an earlier version and
  are being read again, 50 to 100 an hour. A new version starts that over: 12,660 posts at about
  3,700 weighted output tokens each are about 47M, three quarters of the account's 62.5M week.
