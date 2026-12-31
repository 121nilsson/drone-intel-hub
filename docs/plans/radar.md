# Radar: a page that shows the unexpected, and what else could explain it

Written 2026-12-30 by one session with two reviewers: one built on the drafts, one (another model)
tried to bring them down, in two rounds and a short third. The reviewer brought down the first two
drafts; its last word was yes to step 0, and yes to step 1 once the recording rules below were
fixed. Those fixes are in this text and were not reviewed again. Delete this file when the plan is
done or dropped (AGENTS.md, "Working here").

## What the owner asked for

A page that actively shows the unexpected: emerging technology, a new entity, a reporting spike, a
narrative shift, specification drift, source divergence, an information gap. Each signal shows its
normal level, its present level, the number of observations and other possible explanations. A
sudden rise may only mean that the app started reading more sources.

## What the review established (checked in code)

- The archive starts 2026-10-07: 11 whole weeks, of 900 to 1,900 analysed posts each. There is no
  comparable baseline of 8 weeks yet.
- The relevance gate was rewritten on 2026-12-30 without a new `PIPELINE_VERSION`, and it admits
  posts by the catalogue's names; dropped text is erased after 14 days. The past cannot be measured
  again as it was measured then.
- A re-read makes a post `pending` and rewrites its `droneIds`: the past moves.
- `eventId` is the same address, not the same story (`src/entities/dispatch/events.ts`). Nothing
  detects "one story", so independence and a false-alarm rate cannot be stated.
- `publishedAt` is not always when a post was published: Web posts have none, and X through Jina
  gets the collection time (`provenance.sourceTimestamp.semantics` tells them apart on newer posts).
- Events are read since 2026-12-11, parts are kept since 2026-12-25, an `RFLink` has no post or date.
- 54 of 122 sources have an `alignment`; a discovered source has neither `kind` nor `alignment`.
- 8.5 % of confirmed values were wrong (a variant's figure, a one-off event): a list of figures
  that disagree is largely a list of our own misreadings.
- The queue promotes a name as soon as two outlets weigh enough, so a new system leaves the list of
  candidates quickly.

## Design

1. **No model, and nothing is computed when the page is opened.** Pure functions in a new entity
   folder; a nightly job (`radar:scan`, switch `radar_scan`) counts and stores, the page reads.
2. **One recorded row per post and subject** (table `radar_mentions`): the post, the subject, the
   outlet and platform, `kind` and `alignment` as they were then, the publication time and how sure
   it is, the gate version, whether our own search fetched the post, and the post's age when the
   row was written. A row is written once, when the post is first analysed, and never changed.
   Subjects come from `droneIds` and from the candidate's `resolvedInto` (a post filed from the
   queue lacks the entry in `droneIds`); a re-read post keeps its old `droneIds` while it waits. A
   row belongs to a week by the day the post was **collected**, and only posts collected within 48
   hours of publication count in a level; the others are counted beside it. "The week" is the seven
   days that ended two days ago. Posts that were never recorded are counted on the strip. Merged
   entries are resolved when read (`canonicalId`) without counting a post twice; a split is named as
   an explanation. The recording cannot be repaired afterwards, so these rules are tested first.
3. **A gate version is stamped on every post from now on**
   (`src/shared/infra/ingest/ingest-relevance.ts`). Weeks under different versions are not compared.
   The gate also moves with the catalogue's names and learned terms without a code change, so the
   strip shows the share of dropped posts a week as the measured effect. Changes before the stamp
   (2026-12-30) stand in a short list of constants.
4. **Voices are grouped per subject and day** with `groupVoices`
   (`src/entities/drone/verification-sources.ts`), never over a whole week, which chains outlets
   together. Verbatim copies (`duplicateOf`) are shown as "carried by n outlets", not as voices.
5. **A row is a sentence of plain counts with their range**, with no hidden test: "6 sources on 4
   days this week; in the four weeks before 1 to 3 a week". The rule for "more than usual": more
   than in any comparable week, at least twice the median, at least 3 voice groups. The number of
   weeks compared is printed. With four weeks the rule fires by chance in 6 to 15 % of system-weeks
   (the reviewer's simulation), so the verdict needs eight recorded weeks; before that the page
   says "highest in n weeks" as a plain fact.
6. **"One story" is not claimed to be detected.** A row says "several events" when the week's posts
   carry at least two `ReportedEvent`s that differ in country or by two days, otherwise "may be one
   story". The side is stated (the platform when `kind` and `alignment` are unset); one-sided
   reporting is said, not hidden.
7. **A collection strip on top** answers the owner's example without a test: posts per source this
   week against earlier weeks (which also catches a source that started working again), gate
   changes, the backlog (`pending`, `failed`, `degradedRead`), reader versions, new entries, the
   share without a sure publication time. Five whole-stream numbers go into the existing
   `analytics_samples` (`src/shared/infra/analytics/sampler.server.ts`).
8. **Other explanations have three values and carry their number**: "explains", "not seen in n of
   m posts", "cannot tell" (the default when the field is missing). Never "ruled out". A row shows
   those that explain or cannot be told; the rest are behind "all checks". The checks: more
   sources, more volume, one voice group, one side, our own search, new in the catalogue, an
   identity change (ledger), a roundup (a post naming 5 or more systems), a handout (a shared
   picture, maker or official), a look back.
9. **A signal that is not possible yet is shown as a promise**: a date computed from data, how far
   it has come, what is shown until then, and that it turns on by itself.

## The owner's seven signals

| Asked for           | On the page                                                                                                                                                                                                                                                  | When                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| New entity          | **New entries and new names**: entries first reported in the week (not imported) that 3 or more voice groups name, and names with no entry that two outlets carry (step 0 found 4); voice groups, days, side, the nearest known name. No baseline is claimed | Step 1                                           |
| Reporting spike     | **Most reported**: a table of weekly counts per system, without a verdict. It becomes **Reported more than usual** (rule 5) when eight recorded weeks under one gate version exist; silence then too                                                         | Step 1, verdict in step 3                        |
| Information gap     | **Missing and looked for**: the gap search's own list and memory (`missingFigureTargets`, `gapMemory` in `src/entities/drone/collection-gaps.ts`): "one source short" against "searched n times, nothing found"                                              | Step 1                                           |
| Narrative shift     | **Firsts**: the first strike, delivery or production after only an unveiling or test (needs an earlier event, 2 voice groups), the first new operator (`pictureChanges`). Labelled "first we have read; events read since 11 Dec"                            | Step 2                                           |
| Specification drift | **Figures that changed or disagree**: the catalogue-wide list from `src/entities/drone/picture-changes.ts` and `findStepChange`, last 30 days, and a "pending step" (one later source). Labelled "may be an upgrade, a variant's figure or our misreading"   | Step 2                                           |
| Source divergence   | **Maker against the rest**; more groupings when 60 % of claims have a known `kind` and `alignment` (the job counts the share and turns it on)                                                                                                                | Step 4                                           |
| Emerging technology | **Technology spreading**: a dated tag on at most 2 systems gains 2 more systems or another origin within 28 days, 3 voice groups. Until then: new unmapped taxonomy terms of the month, with no claim of a trend                                             | Step 4, at the earliest 8 weeks after 2026-12-25 |

Left out: free-text terms that rise (the attacker chooses what the page shows), p-values, false
discovery rates, injected bursts, a gap-search kind of the radar's own (it would mostly repeat
`missing_figure`), a model that words a shift.

## What the radar steers

- New names: the gap search already looks for a second source for a name in the queue; the row
  shows it.
- Figures that disagree: confirmed values whose attribute is disputed are read first in the second
  reader's tail of confirmed values (`src/shared/infra/verification/entailment.server.ts`), after the
  audited ones. There the reader only holds (`reader_hold`) while the checks pass the value; a
  stored "supported" can confirm it later if the verifier makes it uncertain
  (`src/entities/drone/claim-review.ts`). A row with one side held stays, marked "one side held".
- Step 3: the week's attention becomes one more term in the order of `missingFigureTargets`. The
  search stays `missing_figure`, so its ledger, undo and brake apply.
- The radar changes no catalogue data itself.

## How good it is

Its precision is not measured, and the page says so. What is shown: how many rows each rule would
have shown in each past week (a workload, not an error rate); the share of listed figures the
second reader holds within 14 days; later, the lead of a new name over the day its Wikidata item
was created.

## Steps, first proofs, stop rules

0. **Probe** (`scripts/radar-probe.ts`, read-only): the archive's span, the share of posts with a
   sure publication time per platform, posts per source and week, outlets per system and week, rows
   per rule and week at three thresholds, the share of claims with a known `kind` and `alignment`,
   figure changes in 30 days. Stop rule: a rule that shows more than 15 rows a week, or none, is
   changed before any page is built.
1. **Recording and the first page**: a migration with `radar_mentions` and the night's result, the
   gate version, the job and its switch, the strip, New names and new entries, Most reported,
   Missing and looked for, the promises, the page under Intel. Proof: the strip shows from data the
   jump in the dropped share on 30 December and the sources repaired on 29 December; tests on
   constructed archives in which a new source, a gate change, a re-read, a late collection, a
   waiting post, a post filed from the queue and a merge all land right.
2. **Firsts, the figures list and the reading order.** Proof: the share of listed figures the second
   reader holds.
3. **Reported more than usual** when eight weeks under one gate exist (the end of February 2027 at
   the earliest), with silence and the term in the gap search's order.
4. **Maker against the rest, Technology spreading, a card on the Briefing.** Proof: the lead over
   Wikidata.

### Step 1a: built (2026-12-31)

The recording, without a page. `migrations/058_radar.sql` has the tables, `src/entities/radar/record.ts`
the rules for a row, `src/entities/radar/read.ts` how rows are read (what counts in a level, merged
entries), `src/entities/radar/weeks.ts` the weeks, `src/shared/infra/radar/scan.server.ts` the job
(`radar:scan`, daily 03:21 UTC, switch `radar_scan`). `GATE_VERSION` is stamped on a post when the gate
judges it, and `src/test/gate-version.test.ts` fails when the gate changes without a new one. Where it
differs from the design above:

- **Two tables.** What belongs to the post is in `radar_posts`, one row also for a dropped post, a copy
  and a post that names no system; `radar_mentions` has the post and the entry. The strip's
  whole-stream numbers are read from `radar_posts`, so nothing is added to `analytics_samples` (rule 7).
- **`droneIds` is not only what was filed.** A queued or discarded post keeps there the entry its
  reading was matched to: 1,900 of the 11,214 ties in the archive on 2026-12-31. Each mention says
  whether the post was `filed` on the entry when the row was written. The page must choose, and say
  which.
- **A post's candidates are found both ways**, by `Candidate.dispatchId` and by the post's
  `candidateIds`: on 2026-12-31 1,046 ties were only in the second and 40 only in the first.
- **`judged_at` is recorded too.** A re-read overwrites it, and without it a post that waited three
  weeks looks like one the recorder was three weeks late to.
- **The first run cannot tell when an old post was first read**: the pipeline keeps only the latest
  time. Its rows are marked `backfilled`, and hold the archive as it stood, after its re-reads. A post
  that waits to be read _again_ during the first run gets its row later, and the mark too when it was
  collected more than 48 hours before the recording began (step 1b).
- **The week of a scan on 30 December is 21 to 27 December**: it ended when the 28th began, as in step 0.

### Step 1b: built (2026-12-31)

The night's result and the page `/radar`. `src/entities/radar/result.ts` puts the result together
from one file per part (`strip.ts`, `new-entries.ts`, `most-reported.ts`, `gaps.ts`, `promises.ts`,
`checks.ts` beside it), `src/shared/infra/radar/night.server.ts` reads what it needs and stores it, and
`src/features/radar/radar-page.tsx` draws the newest stored night. A step 2 to 4 list takes its
entry out of `promises` and gets a panel. Where it differs from the design above:

- **A level counts what was filed.** Posts whose reading only matched the entry are said beside it:
  of 24 read, most were words such as "POWER" and "San" with a confidence of 0.05 to 0.2.
- **A filing on an entry the post was only matched to got lost** in the recording of step 1a: one row
  per post and entry left no room for it. The key of `radar_mentions` has `filed` in it
  (`migrations/058_radar.sql`), so the filing gets a row of its own.
- **Only the catalogue's subject is listed** (`inCatalogueScope`). Without that the week of 22 December
  had 18 new entries, 7 of them fighters and tanks, which is over the stop rule; with it 11, and 1 to
  11 in the ten weeks before.
- **Most reported shows the 15 with most sources and the number over the bar** (56, and 7 to 47 in
  the weeks before): at three sources it is too long to list.
- **Names without an entry are of every week read, not of the week**: a week had none, all of them four.
- **A check that explains something says how much of the row** ("explains 4 of 10 outlets"), so that
  one round-up among 60 posts does not read as the explanation.
- **Two checks are always "cannot tell" for now**: an identity change (the Ledger is not read) and a
  handout (who published a picture first is not compared). The page says so once, and in each opened row.
- **"We read more posts" compares shares.** It explains a row only when the system's posts rose and its
  share of the posts that count did not, against the four weeks before taken together. On the week of 22
  December it explains none of the 15 rows; before, it explained a rise by any growth in what was read.
- **An outlet is new to the counts when none of its posts could count in the four weeks before**, judged over
  all its feeds (`newOutlets` in `src/entities/radar/reports.ts`). Judged by feed, a new feed of an outlet
  long read was called new; judged by whether it was read, an outlet whose pages begin to carry a date raises
  levels and nothing says why. Dating the 111 web pages of the week of 22 December leaves the systems above
  their weeks at 17.
- **Web pages count from 31 December 2026**, when they began to be dated as they are read. A page stored before
  that and dated since is recorded without a date: only pages a figure was read from are asked, so an outlet's
  earlier weeks would hold some of its pages and the newest all of them. With them in, 17 became 20.
- **A post collected more than 48 hours before the recording began is marked `backfilled`, whenever it was
  judged.** It waited to be read again on the first night, and its judging time would keep it out of its week.
- **The page opens with the week in short**: what was read, the systems above every one of the four weeks
  before also when the outlets new to the counts are left out (17 that week, five shown), the new entries and the
  number without a confirmed figure. It is a count and not the verdict of rule 5, and some systems pass
  it by chance.
- **A line of a list shows only what explains something**, the largest part first; every check, also "cannot
  tell", is in the opened row (rule 8 had those on the row).
- **A search for a figure is told by what it gave**: no page it could use, a page without a figure, or a
  figure that is not confirmed. One that was taken back is said apart and not counted among them.
- **A post recorded as irrelevant and recovered later keeps its row** and never counts in a level (about 9
  posts in three weeks). A row is never changed, so this is said on the page and not repaired.
- **A post that cannot be recorded is skipped, not waited for**: a refused batch is written post by post, and
  what is still refused is counted, named in an alert and tried again the next night. A date that no
  calendar has is recorded as no date. A read that fails is tried twice more, and a database that stays away
  fails the run.
- **A stored night is read by its shape and not only its version** (`src/entities/radar/stored-result.ts`), and
  a test fails when the shape changes without the version.
- **The count gives the event loop back between its steps** (`inSteps` in `src/shared/infra/event-loop.ts`):
  on a copy of the live archive one block was 28 s and is now about 0.4 s, and the scan went from 32 to about 6 s.
- **The days after the week are on the strip**, marked as in no week yet. The gate change of 30 December
  (39 % dropped, 20 to 30 % on each day since the 19th) and the sources repaired on the 29th show only there
  until the week reaches them.

### Steps 2 and 3: built (2026-12-31)

Firsts (`src/entities/radar/firsts.ts`), the figures list with its proof (`src/entities/radar/figures.ts`),
the verdict and silence (`src/entities/radar/usual.ts`), and what the radar steers
(`src/shared/infra/radar/steering.server.ts`, switch `radar_steering`). A stored night is of version 2.
Measured on a copy of the archive of 2026-12-31. Where it differs from the design above:

- **The first new operator is read from the readings, not from `pictureChanges`.** Operators have been
  recorded with a date only since 22 December: 60 in the newest week and none before, one source each and
  mostly old news. The list has the first user outside a system's own country that two outlets name, when an
  earlier post named only the maker's country. With it Firsts has 6 rows in the newest week and 0 to 3 in the
  ten before; of the 6 one is a strike and five are users, mostly old facts read for the first time. They
  stand under a heading of their own.
- **"Only unveiled or tested before" is judged by earlier weeks**, not earlier posts: Dan's production was
  read a day before its strikes.
- **The figures list takes changes between two confirmed values that lie further apart than two sources may
  without disagreeing, or where sources began to disagree.** All changes were 22, 18 and 9 in the newest three
  weeks. The chosen rule gives 1, 3, 1, 1 and then none, so the list goes back four weeks; a demand for two
  outlets left it habitually empty, and `findStepChange` alone gave none in twelve weeks. What is left out is
  counted on the page (41 small, 9 not confirmed, 21 outside the subject).
- **The verdict comes a week later than step 1's page said: 7 March 2027 at the earliest.** Rule 5
  compares with eight recorded weeks before this one, and this one must be recorded whole too, so nine are
  needed. `recordedWeeks` counts the newest among its eight.
- **The rule flags about 4 % of system-weeks** (29 of 682, over the newest three weeks, when weeks read from
  the archive are treated as recorded; a simulation, not on the page). With eight weeks compared, chance alone
  puts a system above all of them in at most one week of nine.
- **The week's attention comes after the class, never searched, and the day of the last search**, and before
  the exact time of it and the outlets of the last 60 days. 6 of the 15 rows shown move up for it. The ledger
  row of such a search has `radar` with the night and the outlets; no event kind is new, because only the
  order of work already done is changed.
- **The second reader takes disputed figures first whether or not a night exists**; what the newest night
  lists is added to them. 154 of 2,535 confirmed values were in a disputed figure, 107 of them unread.
- **After a deploy the page says that the newest night is of another version** until `radar:scan` has run.

### Step 4: built (2026-12-31)

Maker against the rest with its other groupings (`src/entities/radar/maker.ts`), the parts that spread
(`src/entities/radar/spreading.ts`) and the new terms shown until then (`src/entities/radar/new-terms.ts`),
a line for firsts and changed figures in the summary, and a card on the Briefing
(`src/features/briefing/radar-panel.tsx`). A stored night is of version 3. Measured on a copy of the archive
of 2026-12-31. Where it differs from the design above:

- **Maker against the rest is no list of the week.** Both state a value on 14 headline figures, and the two
  differ for as long as they do. Beyond the tolerance of the consensus there was one row, a misreading; so
  the list also has, under a heading of its own, values more than 5 % apart (what two sources may round), and
  has two: Akinci's payload, 1,500 kg from Baykar against 1,350 kg, is the other.
- **The maker is a maker's source that speaks of its own side's system** (`claimInterest`). A maker that writes
  of another's system is one of the others. Where the source goes only by the country, the row names the
  entry's maker (Chaparral: Elroy Air, while Kratos speaks).
- **The other groupings turn on at 60 % of the claims**, 25 % now (2,180 of 8,556). Nothing else than somebody
  classifying sources moves it, so their promise has no date. Nine of the 122 sources, all news outlets with a
  kind and no side, would take it to 62 %.
- **A part is known by its name**: a family, a maker, a model or a designation. One on no system before
  counts as "at most two". With the archive's dates moved forward the rule gives 2, 0 and 0 rows in three
  successive weeks, and 8, 4 and 2 parts that too few outlets tell of; these are from the first days of
  dated parts and say little. Measure again in February.
- **New terms are of the last 28 days, not of the calendar month**, which would be empty on its first day. 87
  terms had no tag; 85 of them come from one outlet. The two left are "single engine" and "air-launched".
- **The lead over Wikidata cannot be measured yet.** The loop `evaluation:external` stores an item's id and not
  the day it was created, and only for an item that states a figure we have. The page says how many new
  entries have a known item. It takes the day of the item's first revision, stored with every match.
- **The card reads the stored night when the page is opened**, as the Briefing's events do, and not through the
  job that writes the briefing's text.

## Step 0: what the probe measured (2026-12-30)

Run read-only against the live database; weeks end 2026-12-28. The probe is cruder than the plan:
a voice is an outlet, and a system's mentions are today's `droneIds`. Its counts say what order of
size to expect.

- **The archive.** 25,006 posts since 2026-10-07, 16,103 analysed, 11 whole weeks. 900 to 1,900
  analysed posts a week. The dropped share is 22 to 28 % in every week; the gate change of 30
  December falls after the last whole week, so no number shows it yet.
- **Publication time.** Telegram, RSS and Bluesky posts are dated and 95 to 97 % of them were
  followed live (collected within 48 hours). None of the 893 analysed Web posts is dated. 290
  analysed posts were fetched by our own search, 221 of them filed under a host no source stands
  for; those are undated too.
- **Sources.** 32 to 36 sources were steady in each week (posts followed live in 3 of the 4 weeks
  before). 32 to 38 sources gave posts a week until the week of 21 December, when 57 did: 23 of
  them had given none in the four weeks before.
- **Counts are small.** A system named in a week is named by one outlet at the median, by 3 or 4
  at the ninth decile, and by 17 at most. 145 to 343 systems are named a week.
- **"More than usual" with four weeks: the stop rule is met.** Counting only entries older than
  the four weeks, at 3 outlets the rule shows 4, 4, 6, 9, 17, 21 and 29 rows in the seven weeks it
  can be run on. Counted on the steady sources only, the last week gives 16 and not 29: the 23
  sources that started giving posts made 13 rows. At 4 outlets on steady sources it shows 0 to 11
  rows. So the verdict waits for eight weeks (step 3), is counted on steady sources, and is
  measured again then.
- **New names: the list of candidates is empty as a signal.** Of 603 names that no entry has or is
  tied to, on posts followed live, 600 come from one outlet, 3 from two and none from three: the
  queue makes an entry of a name before it gets there. New entries carry the signal: 51 to 310
  entries are first reported in a week, and 1 to 15 of them are named by 3 or more outlets in that
  week (17 in the first whole week of the archive). **So the list is entries first reported in the
  week that 3 or more outlets name**, and the names from two outlets beside it. 599 entries were
  first reported in the 30 days to 28 December, 82 of them named by 3 or more outlets: a 30-day
  list is too long with the bar and far too long without it.
- **Whose word.** Of 8,657 claims from reports, 98 % point at a stored post, 69 % at a source with
  a `kind` and 25 % at one with a `kind` and an `alignment` (88 and 54 of 122 sources). Maker
  against the rest can be built; other groupings are far from the 60 % they wait for.
- **Figures that changed: the stop rule is met.** In 30 days the history of headline figures has
  102 lines where a figure replaced an earlier one (some of them disputed after the change) and 13
  where one became disputed without moving (126 and 21 over every attribute): about 27 rows a week.
  Step 2 narrows it before it is built.

## Not answered

- Three channels of one mind can still make a "new name"; the page says "one side only" and does
  not prevent it.
- Weeks before 2026-12-30 can never be compared with weeks after; the verdict waits for step 3.
- The same gate version is not the same gate: the catalogue's names and learned terms move it.
