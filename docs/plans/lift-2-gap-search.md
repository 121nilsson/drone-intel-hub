# Plan 2: gap search that searches

Part of the [lift plan](lift-plan.md). The largest effect. Plan 1 (carried figures),
which it waited for, was built 2026-12-25. The search provider is our own SearXNG container.

**Status 2026-12-27:** all nine points are built. First proof 1 passed: at least 55 of the first 60
targets are real systems, of 736 in all, 107 of them with a scope. Proof 2 is read: 19 of 40 figure
searches gave the right range (8 asked for), and the stop rule for wrong confirmed figures was met in
both halves, so the checks were fixed twice. Proof 3 gave 6 of 97, so point 9 steers and does not
confirm. Proof 4 is open: 40 searches on makers' sites, to be read when they have run.

**Proof 2, first half, 2026-12-25.** 40 searches, 20 of them for a figure, stored 63 pages; 59 were read
by the pipeline within four hours and every figure was read against its page by one session.

- **Gained:** 7 of the 20 figure searches gave the right range of the system searched for (Geran-2,
  Shahed-131, Guardian 3, PAC-3, Parody, Piorun, Giraffe 1X), 1 of them confirmed (Piorun). The rule asks
  for 8 of 40. The pages also gave confirmed figures to others: THAAD, Arrow 2, Anka 3, MQ-25A, FP-7.
- **Wrong:** about 50 of 390 distinct figures (13 %, limit a quarter), nearly all of them unconfirmed.
- **Wrong and confirmed: 6, limit 2. So the stop rule was met.** Three were the limits of the drones a
  laser is made for (LOCUST X3), one the low end of a span as the highest (Arrow 2), one the price of the
  electronics as the drone's (Gerbera), and one the MQ-9A's endurance under Erieye ER, through the
  alias "Extended Range". All six stood on pages of sources we follow, so
  ordinary collection had the same gaps. Verifier 33 holds all six and changes no other of 5,609 stored figures by its new rules.
- The day's 40 searches were spent before the figures were read, so no search ran in between.

**Proof 2, second half, 2026-12-27.** 40 searches, 20 of them for a figure, stored 59 pages; all were
read by the pipeline, and every figure was read against its page by one session.

- **Gained:** 12 of the 20 figure searches gave the right range of the system searched for, 5 of them
  confirmed (ZIRKA, Sea Baby, Pantsir-S2, Tor-M2, DragonFire) and 7 not (С-300, WARDEN, Linza,
  FP-1 / Lyutyi, P-18 Terek, GJ-11, Black Betty). Both halves: 19 of 40, 6 confirmed.
- **Wrong:** 77 of 434 distinct figures (18 %, limit a quarter), 91 (21 %) with the doubtful ones.
- **Wrong and confirmed: 23, limit 2. The stop rule was met again**, by other faults than the first time.
  Eight were another system's in a comparison (the Reaper with the Wing Loong II's speed, range,
  altitude and weights, the Arrow 2 with the Arrow 3's 2,400 km). Six were the shortest range or the near
  end of a reach (Tor). Four were the missile's or the gun's (Tor-M1, Pantsir-S2). Two were the Osa-AKM's
  under Osa, one SMArt's guidance from the words "Smart Munitions", one a tracking distance, and one is
  planned for the next version (ZIRKA).
- All 23 stood on pages of sources we follow, so ordinary collection had the same gaps.
  Verifier 35 holds 21 of the 23. The two left are the tracking distance (Панцирь, 24 km) and ZIRKA's
  2 km. Of 6,091 stored figures its rules change 22 from confirmed to unconfirmed, two of them outside
  this proof (HERO 90), and all 22 were read and wrong.
- Found on the way: a verdict was not made again when the catalogue gained a name. 17 stored
  figures were confirmed that the same rules no longer confirm, among them the Osa-AKM's, whose entry came
  after the figure. Fixed the same day: `verification:rejudge` judges every figure again each night.

**Proof 3, 2026-12-27.** Of the 97 sites 6 are named with their maker in a post from an outlet we
monitor (rostec.ru, anduril.com, helsing.ai, iai.co.il, archer.com, smart-shooter.com), and 30 were
asked for. Ten of the 97 are outlets we
follow already, whose figures confirm without this.
So point 9 is built to steer only.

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
   for what the entry is that has no confirmed claim and does not wait for the second reader or its
   vote: that one may be settled without a search, so the next is asked for instead. The query never
   carries the value we hold, or it finds the pages that repeat it. Put the maker's name in the query
   when it is known, else a second name of the system. A target's id is tied to `KEY_FIGURES` today, so its key and its yield change
   with this.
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
   - the page is on the site of a maker we already have as a source (21 of 98 sources are), or on a
     maker's site that point 9 lets confirm.

   Two outlets that are both known only from our searches do not confirm each other. A page on the
   site of an outlet we already collect confirms as any other post.

   The figure is shown at once, marked unconfirmed. The mark must be on the claim, since `claimGrade`
   sees no posts. Build it as the held mark in `src/entities/drone/verification-held.ts` is built: set
   and taken off in the hourly verification run, also for claims that run would otherwise skip as
   settled. `claimGrade` reads it before the line that confirms an applied unit correction. The count
   of sources on a claim takes no role, so the witnesses need a count of their own.

   **Which pages are opened.** Pages of outlets we monitor and of makers first, as for
   `WITNESS_KINDS` today, since only they can confirm. Wikipedia and its copies are passed over for an
   entry that has its Wikipedia import already (47 of the 155 systems with only unconfirmed figures);
   for the others Wikipedia is one result among others.

   **An unconfirmed figure we already hold is never the second witness**, also when the only doubt is
   which system it is about. This was proposed and reviewed on 2026-12-23. It could reach 17 systems.
   The posts of 11 were read, and in 7 the figure was something else's: SM-3 has a destroyer's range
   and speed, Speartooth has the figures of Saab's underwater vehicle. A made-up page that repeats
   such a figure passes the verifier.

7. **Siblings.** For the same posts, a figure passed only by `identity.post` is `uncertain`. The page
   must name the system in the figure's sentence, or in the heading or sentence it leans on
   (`identity.antecedent`, which is how a maker's table of figures passes).
8. **Undo.** A Ledger undo per search. Today there is none: `gap_searched` is written as not
   reversible. It takes back what each stored post gave the catalogue, sets the posts aside, and rests
   the target. The code that takes a reading back is private to `stageReanalysis`
   (`src/shared/infra/ingest/retraction.ts`); expose it, and follow the undo of merges in
   `src/shared/infra/ingest/undo-merge.ts`. It covers claims, activity and events only until
   plan 3 adds parts, payloads and sensors.
9. **The maker's own site first.** Built 2026-12-27 to steer the search only (proof 3). The system knew no
   maker's address, apart from 19 sources entered by hand (21 maker sources, two of them Telegram
   channels). Wikidata has one (P856) on the maker's item.
   - **Finding it.** `src/entities/drone/maker-site.ts`. Match the maker's name, exactly, against labels and
     aliases. Keep an item when its country is the origin of the system and its description or type is
     about defence, aircraft, drones, ships or radar. Take the site only when one address is left, and
     never a host many bodies share (`gouv.fr`). A name alone is not enough: "Kongsberg" is a
     municipality. One question to Wikidata covers a run's makers. The proposal also took an item that the
     system's own Wikidata item names as maker; that is left out, since it needs a second question and
     gave 9 of the 118 names.
   - **Using it.** The entry's first search is `site:<address> <name>`, under a key of its own, and
     results elsewhere are passed over. The general search is still due and comes at the next run. An
     entry takes two of the day's searches, the first at most once in 60 days.
   - **Which entries.** Only one whose own origin is the maker's country: our "Poseidon" is the Russian
     torpedo with Boeing as maker, and Boeing's page is about the P-8 aircraft. An origin that was
     filled in from the maker (`derivedFromManufacturer`) counts as none. An entry without an origin is
     searched when the maker's other systems say where it is.
   - **When it confirms.** Never by itself, since anyone can edit Wikidata. A figure from such a page is
     unconfirmed under point 6 unless we follow the site.
   - **Record.** Nothing is stored but the search: its Ledger event carries the address and the Wikidata
     item, and its undo rests that address for the entry. The proposal's event per address was for
     addresses that confirm.
   - **Today's targets.** 184 of 702 have an address, 25 of the first 60. Every address was looked over
     by one session: none is another company's, and one is a navy's (Pyrpolitis). No page was read.
   - **Not now.** Reading PDFs (3 of the 11 systems below need it). Never accept a certificate that
     does not verify, or work around a bot check, to reach a page.

Existing brakes stay: 40 searches a day (`GAP_DAILY_SEARCHES`), 10 targets a run, 3 pages a target,
the guarded fetch, the relevance gate and the switch `gap_collection`. Add one: the kind
`missing_figure` stops itself when more than 10 % of its last 40 decided searches were undone or had
their figures rejected afterwards.

Cost at the cap: up to 120 posts a day at about 3,700 weighted output tokens, some 3M of 62.5M a week.
Pace: half the slots is about 20 systems a day, fewer since point 9: about a quarter of the targets (184 of 702) now take two searches. Simulated on 2026-12-25 with a constant catalogue, 677
of 736 targets have been searched once after 60 days (280 before the ones never searched went first).

## Trial searches, 2026-12-23

25 systems that hold only unconfirmed figures, one search each through our SearXNG container, nothing
stored. "Holds the figure" means that a sentence names the system and has a number with the right kind
of unit. Nobody read the pages, and tables are missed.

| Of 25 searches                                                    | Count |
| ----------------------------------------------------------------- | ----- |
| An outlet we monitor among the ten results                        | 9     |
| A page of such an outlet holds the figure (up to 3 opened)        | 1     |
| Only another page holds it (up to 3 opened, Wikipedia not opened) | 8     |
| Wikipedia or a copy of it among the first three results           | 10    |

So searches may find figures for about a third of these systems (9 of 25: 18 to 57 %) and confirm few
under point 6 (1 of 25: 0.1 to 20 %). That is too few to change point 6 on. If the first 40 searches
say the same, turn to makers' sites before loosening anything (point 9): of 100 such systems 75 have a
known maker, and 2 have one we follow.

One of the three search engines began refusing at one search every two seconds. A run needs a longer
pause between searches than that.

## Makers' sites, measured 2026-12-24

508 maker names of 1,090 systems, looked up in Wikidata:

| Of 508 maker names                 | Count |
| ---------------------------------- | ----- |
| No company of that name            | 268   |
| A company without a site           | 30    |
| One company, with a site           | 145   |
| Several companies of the same name | 65    |

Of the 145, 132 were right, 10 wrong and 3 unclear, judged from name, description and address. The rule
in point 9 lets 118 names through (87 from the 145, 31 from the 65), none of the 10 wrong ones among
them, and refuses 46 right ones. It was written after reading the list, so expect it to do worse on new
names. A few of the 118 lead to the owner or a ministry. All 12 of our maker sources that it could be
checked against have the same address in Wikidata. The 118 names share 97 sites, 87 of them not among our
sources.

They reach 37 of the 157 systems with only unconfirmed headline figures. One search each on the maker's
site, and the pages read by hand:

| Of 37 systems                            | Count |
| ---------------------------------------- | ----- |
| Headline figures of the right system     | 11    |
| Named, without a headline figure         | 6     |
| Not found on the site                    | 6     |
| Site could not be read (10 are Russian)  | 13    |
| Figures of another system (Boeing's P-8) | 1     |

In 6 of the 11 a figure agrees with one we hold. 3 of the 11 have theirs only in a PDF, and of the other
8 the origin condition refuses GQM-163 (wrongly filed as Ukrainian) and does not confirm Saildrone (no
origin). So the step finds figures for at most about 7 of 37, and confirms 6 of them if every address
has its second basis, fewer otherwise. Nothing was run through the verifier, and the 214 systems with
such a maker and no figure at all were not tried.

## First proof

1. Without a provider: print the first 60 targets and read them. Go on if at least 45 are real
   systems.
2. With one: 40 searches on scoped entries. Read every figure stored, against its page. Count how many
   systems gain a figure, how many of those are confirmed under point 6, how many of the unconfirmed
   ones are from a maker we do not follow, and how many are another system's or a carried thing's
   (what plan 1 is for).
3. Then for point 9, before it is built: count how many of the 97 sites are named with their maker in
   a post from a monitored outlet. Under 30, build it to steer only.
4. With point 9 built: the same reading of 40 searches on makers' sites, under the same stop rule for
   wrong figures.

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
