# What a figure is true of

Written 2026-12-29. Steps 1, 2, 3a, 4a and 5 are built. The owner decides when each of the others starts. It joins three drafts, this one and two
by other agents, after their claims were checked against the code and the live database. The steps were
revised after three reviews; what they changed is listed further down.

## Goal

A Nissan Micra stays a Micra when it gets a new engine, and one model year is sold with three. The
catalogue should say the same about a drone: which fit, which circumstance and which time a figure
is about, and who says so. Today it shows one number.

## Measured 2026-12-29

On a copy of the live catalogue: 2,422 numeric figures of 1,651 systems.

**The number shown could be picked by chance (fixed by step 1).** One source counts once, with its
latest claim. When a post stated several values, all had the same date and the tie went to the claim's
random id. With new ids on the same claims, 138 figures changed, 93 of them by more than 20 %, and 36 of
those were not marked unconfirmed. TOLUN showed 87 km; its post says 87 km from a fighter and 52 km from
a UAV.

**Most differences are not flagged.** Values under one figure differ by more than 20 % in 163 cases,
and 15 are shown as disputed. Sources disagree only from 60 % of the median
(`src/entities/normalization/core-registry.ts`), unconfirmed values are left out when a confirmed one
exists, and one source's own values never meet. A change over time is looked for only among disputes,
so 140 to 160 km/h could never show as one. No figure shows one today.

**Why the values differ.** Two readers read all 163 with their posts, apart from each other. They gave the same cause in 152; two of the other 11 fall in the same row below. Both are the same model, so
this is agreement and not proof.

| Cause                                       | Cases | Words that tell them apart are in the stored quote |
| ------------------------------------------- | ----- | -------------------------------------------------- |
| Another measure, a part, an event           | 44    | 13                                                 |
| Another version's figure (FP-2 under FP-1)  | 36    | 9                                                  |
| Same system, another fit or circumstance    | 34    | 29                                                 |
| Sources disagree                            | 20    | 1                                                  |
| Changed over time (4) or planned (7)        | 11    | 9                                                  |
| Misread                                     | 3     | 2                                                  |
| Cannot tell, or the readers differ on cause | 15    |                                                    |

So about half are figures on the wrong entry or the wrong measure, which no display can repair. 45
are the Micra case, and 38 of those can be labelled from quotes already stored, without a new reading.

The 36 are not one kind. In 17 the text names exactly one other entry, in 1 two of them, in 8 a system
the catalogue has no entry for (Molniya-2, Spyder LR). In 10 it names nothing (one reader's sorting), only "the initial
production version" or "an upgraded version": by rule 1 below that is a label and not another entry.

**Sources.** 84 % of the figures have one independent source. Of the 1,206 not marked unconfirmed,
936 have one: "Confirmed" says that the figure was read correctly, not that anyone else agrees.

**Tracing back.** 403 figures have two or more posts, and 181 have a date on all of them. A post names
where it got its content for 733; for 10 we hold the same figure from that outlet.

**Confirmed values that are wrong.** The sample of 2026-12-29 found 17 wrong of 200. 7 of them are a
label's work: 5 one-off events, 1 plan, and Sea Dart's other size. 4 more are another variant's figure.
Water ranges shown as land range are held by the verifier since the same day.

**Right figures that the verifier took away (until step 3a).** `identity.other_named` failed a figure when its
sentence names another entry and not this one. On that day's copy it held 348 claims on 266 figures out of the count; for
161 of those figures nothing else was stored. (The copies of 2026-12-30 have 349 and then 353, as posts come in.) 50 of the claims, drawn at random with one per post, were mixed with
25 others and read by a reader who did not know what the sample was for: 44 are this system's own figure
(88 %, 76 to 94), and in 41 the value is right too. The author of this plan, not blind, found 32 clearly
its own, 11 unclear and 7 rightly out. The other name is the target ("drones and Shaheds at up to 50 km"),
the maker ("Fire Point's product"), what it is compared with, a second name of the same system (LRASM for
AGM-158C), or an ordinary word ("power", "calibre"). No later step found this: the second reader did not
read a failed claim unless it was audited, and the nightly second look uses the same rule.

**What the second reader says (2026-12-30).** 1,310 confirmed claims rest on its vote and 1,940 on the checks.

- _Another version's figure._ 26 claims read by hand as a sibling's, without the three that the namesake rule
  holds: it supported none, contradicted 8, did not find 15, and has not read 3. None of the 8 is out of the
  count: in 6 its true controls for that family have not earned an objection,
  1 has no passage, and 1 is on a verified claim, where a hold is what can act. In the whole catalogue 59
  contradicted claims are out and 140 wait, 118 of them for that reason.
- _Another measure._ 35 claims: 3 supported, 7 contradicted, 14 not found, 11 not read.
- _One event as a capability._ Of the 5 events and the plan in the sample of 200 it has read 5, and supported
  all 5. On 100 constructed events (`one_off`) it supported none, so those controls do not show this error.

**Dates (fixed by step 1).** The dossier printed the day a report was read as if it were its date. It is
another day than the publication for 2,035 of the 3,515 claims that have both, and more than a week off
for 1,184. It now prints the publication, or says "read".

## The model

| Car                                  | Here                               | Told apart by                                  |
| ------------------------------------ | ---------------------------------- | ---------------------------------------------- |
| Micra                                | Geran                              | Family entry (exists)                          |
| Micra K12                            | Geran-3                            | Its own entry, `variant_of` (exists)           |
| 1.2 or 1.4 engine                    | Geran-2 with a 50 or 90 kg warhead | Label on the claim, kind `fit`                 |
| Top speed with a roof box            | 65 km at 7 km/h, 40 km at 26 km/h  | Label on the claim, kind `condition`           |
| Next year's model                    | "Aims for", "series version"       | The rule `attribute_words.plan` (exists)       |
| 140 km/h, then 160 with a new engine | Warhead raised from 300 to 500 g   | Not built, see "Left out"                      |
| One car did 171 on a test track      | One ferry flight of 1,408 km       | The rule `attribute_words.one_flight` (exists) |

Rules:

1. **A name makes an entry, a circumstance makes a label.** Never an entry like "Geran-2 (2025)". A
   label that names another entry is refused: that figure is on the wrong entry (step 3).
2. **A label is the source's own words**, found in the stored quote or its sentence. Without them the
   claim has no label.
3. **No label means "not stated".** Such a claim is shown, and supports no labelled value. It is the
   normal case, not a leftover.
4. **A new value replaces an old one only when a source says so.** A later publication date is a later
   report. A new option does not end the old one.
5. **A label never confirms a figure and never changes its value or its source count.**
6. **A planned or one-off value never speaks for the system beside a confirmed one.** Alone it is shown as
   unconfirmed and says why.
7. **Combinations are not made up.** Two warheads and two engines are not four builds.

## Steps

In this order: 3a, 2, 4a, the dates of web pages, 3b, 4b. Each is one branch and one merge, and each commit gives
the after-number beside the expected one. Now (2026-12-30): 444 of 1,680 systems have a confirmed headline
figure, 116 of the 236 known to be unmanned or counter-drone, and 17 of 200 confirmed values are wrong.

### 1. No figure by chance (built 2026-12-29, without the span)

A source speaks with its latest report, the one published last. When that report gives several values a
fixed order picks one, never the id: most other sources, then most quotes, then the highest. The dossier
lists the others beside it ("87 km, also 52 km") and dates a claim by its publication.

**Proof:** new ids and a new order of the claims change no numeric figure on the copy (about 145 before).

**The span was tried and dropped.** The proof asked for 45 right of 50. 22 were: in 27 an end belonged to
another system or measure (a sibling's payload, an altitude filed as a range), and one could not be
judged. What would bring a span back is in step 4b.

**What it does not do:** make the figure right more often. In 36 other cases the fixed order chose a right
value in 21, as the random pick had. Steps 3 and 4a are for that.

Older and still open: a worded attribute ("GPS", "inertial") whose sources tie shows the one stored
first, and `src/entities/source/outlet-accuracy.ts` breaks the same tie by stored order.

### 2. Three questions behind "Confirmed" (built 2026-12-30)

One line under a figure in the dossier, opened for more:

- **Read correctly?** The checks and the second reader, as today.
- **Who else says so?** Independent sources, which count once and why, and which give another value.
- **How is it known?** Only the maker's or own side's word can be told from what is stored
  (`src/entities/source/source-interest.ts`). Nothing else is shown.

**One count.** The list must be the groups `consensus()` counted (`clusterObservations`), each with why it
is one and which value it gives. `explainFigureSources`, which the panel of one claim uses, counts by
another rule: sources within 5 % of that claim's value. The two numbers differ for 164 of 2,101 figures,
so showing both would contradict itself. Echo networks are known only on the server; until the page has
them the list says that two outlets may be one.

Other values are called "other values reported", never a contradiction: most are not one.

**Proof:** for every figure on the copy, the number of sources in the list is the number beside the figure.
**Expected move:** none in the numbers. It says what they mean.

**Result (4,886 figures of 1,868 systems, 2026-12-30):** no figure changed, and the list was as long as the number
in all of them. The sources come out of the same pass as the figure (`readFigure` in
`src/entities/drone/consensus.ts`), so they cannot part. Of the 5,395 sources 4,968 give the figure shown, 218
another value and 209 wording that cannot be compared with it. In 11 figures no source gives the value shown: it is
the middle of a range one of them gives, and the page says so. In 164 figures every claim a report gave was ruled
out, and the page says that instead of "no report gives it". 32 figures read "Confirmed" beside "unit unknown"; there the
answer is that the number was read and its unit was not. The panel of one claim now says what it counts:
sources that give that claim's value, within 5 %.

### 3. Whose figure it is

**3a. Another name in the sentence is a doubt, not a failure (built 2026-12-30).** `identity.other_named` ends
unconfirmed instead of failed, under the same rule id, so the audit per rule still sees it. The second reader then
reads the claim. The rule was changed with `deterministic-38` by other work that came to the same end (53 of 60 read
there were the system's own), and the closed vote below was added after it. Judged again by the present code, 326
of the 353 claims it had rejected are held by it and 27 by another rule now; without the closed vote 12 of them would have been confirmed at once.
Opening the vote is not built.

No test for "the text gives it to the other entry" is built. The one there is (`namesForeignSubject`,
`namedOnlyBeside`), turned to the other name, was tried on all 349: the other is the subject in 22, only beside
in 9, neither in 313, and 5 could not be placed. On the 50 read blind it fails 4, and 2 of those are right figures.

_What stands behind it._ Not CI: the known answers fail a build only when a wrong case is **verified**, so they let
this through by construction. The risk is the step after, when the reader's vote makes the figure confirmed.
So it lands with the vote closed, in a set of its own beside `ABOUT_THE_FIGURE`
(`src/entities/drone/claim-review.ts`). That set is also what `src/entities/drone/unconfirmed-reason.ts` and
`src/features/autonomy/uncertain-claims.ts` read to say "waits for a new report" and "not a figure for the
system", and neither is true here. These say what they are: the sentence names another system, and the
reader's vote is not let through for that yet. The reader does read them: its queue
(`src/shared/infra/verification/entailment.server.ts`) asks about every uncertain claim whatever rule
holds it. 4 of the 349 have no post id and are never asked.

_Opening the vote (a change of its own, later)_ takes both:

1. Those its vote would confirm are read blind by two readers, one claim per post, all of them or 100, mixed
   with as many other confirmed claims. A claim counts as another system's when either says so or is unsure.
   At most 5 %. Under 20 to read is too few to tell, and the vote stays closed.
   **Read on 2026-12-30, and it holds:** neither reader found another system's figure among 25 (an upper bound of
   11.3 %, reckoned as in 2). The vote would have confirmed 40 claims that day, on 26 posts and 22 systems;
   in one of the posts another figure was read. 7 more were read that the vote would not confirm, since they come from pages only
   our own search found: none another system's either. They were mixed with 32 other confirmed claims
   (one reader was unsure of one) and 7 cases filed under a wrong system on purpose, which both readers
   caught. An eighth was dropped: its post gives both systems the same figure. What the readers did doubt
   is the attribute: both in 3 of the 25 (a radar's range as the aircraft's, a video link's distance as range,
   the altitude a radar range is given for), one of them in 1 more. Of the 32 confirmed ones, both did in 2.
2. The reader's record on the `named_system` controls
   (`src/entities/drone/real-error-controls.ts`), the same error with a known answer: its bound within
   5 %, all families together, since the largest has 21 answers. **Since 2026-12-30 it counts posts and goes on
   past 100 answers.** The 100 answers were about 63 posts, and two of the three mistakes about one of them: 2
   of 63, a bound of 9.7 %. With 2 it takes 124 posts, so 61 more without a mistake; 32 could be asked about that day
   and the rest come with new posts. The two on one post were the control's fault: the post gives "the 450 kg
   tandem BROACH warhead", SCALP carries it, and the reader was asked about SCALP. Such a control is no longer
   built (the figure is filed from the same post, as the same measure, under an entry that may be the asked system). The old
   answers stay as they are: striking them after seeing them would let the reader through by changing its ruler.

Every claim it confirms or lets go gets its ledger row. `stampReaderVotes` writes one only when the stamp
changes, and closed claims already carry a stamped vote, so opening by lifting the set alone would confirm them in silence.

_The gate itself is not built._ A session that had not written the plan for it tried to disprove it on
2026-12-30. What it found, and what the gate has to answer when the record is near 124 posts:

- **The gain is small.** 40 claims, 16 figures with nothing else confirmed, 4 systems' first confirmed headline
  figure. Read by hand, 13 of the 16 are right, 2 are another attribute (ZALA Z-20's 100 km is its video link,
  GlobalEye's 35,000 feet a condition for its radar) and 1 is unsure. Neither condition looks at the attribute.
- **One record for several models.** nemotron gave 97 of the 100 answers and read 22 of the 40 claims, and none
  of those on the 4 systems. A record per reader is the honest one, and it leaves those 4 out.
- **Repeated looks.** A reader wrong in 5 % passes at some point before 300 posts in 14.8 % of runs, looked at
  after each one, and in 10.1 % looked at every 25. From 2 of 63 on it is 15.6 % and 12.5 %.
- **`stampVotes` runs after every few questions**, so a cap belongs to the run and not to the stamping, and closing
  is never capped. A vote has no undo on the Ledger page, only a hold has.
- **A way round it, mended the same day.** When the other system was merged into an entry that held its name
  as a candidate alias, the name was lost (`unionAliasClaims` in `src/entities/drone/identity-group.ts`). The sentence then
  named nobody, another rule held the claim, and the vote confirmed it. It happened when Reaper was merged into MQ-9
  Reaper: 14 claims, all right by their quotes. A merged entry's own name is now always a name of the entry it
  went into, unless an analyst rejected it or it is a bare "Block 5".

The second one is read at every stamping of the votes, as for the votes it has. So the vote closes by itself when
the record goes over budget. The audit per rule cannot be what closes it, since a person answers it. Known limit:
the blind reading is done once, and both readers are models of one maker.

_The run that applies it:_ the first `verification:run` after a new verifier version judges every claim again in
one go, without the cap of `verification:rejudge`, and its ledger row has totals and no undo. The way
back is a revert with a new version. So `scripts/verifier-diff.ts` is read before the merge, and the run's
totals are compared with it afterwards.

**Expected move, written before it was built:** 349 claims come back, 305 of them on systems the catalogue is about. 149 figures there have
nothing else, 46 of them headline figures. At most 9 systems get their first headline figure, and at most 18
their first confirmed one, the latter only once the vote is open. The price: about one in eight is
another system's (6 of 50), and shows as unconfirmed where nothing better is stored.

**3b. A figure of another system leaves the count when the reader contradicts it.** That mechanism exists
(`readerObjects`); what is missing is its standing, not a verifier rule: see the 118 above. So the true
controls are asked first where most contradicted claims wait: payload, speed, dimension and endurance in English
and range in Ukrainian, 59 of the 118. Each has 1 or 2 false objections in 60 to 91 decided answers
and needs 93 with one, 124 with two. The budget is not changed.

- "Not found" takes nothing out: the reader says it of 70 of 1,194 true controls (5.9 %), which is over budget.
- It does **not** solve the 44 of another measure, the largest cause. 7 of the 35 claims read are contradicted, and
  those gain from it. For the rest there is no mechanism yet.
- An objection is lost again when later answers take the family over budget, so asking there first cannot buy it.
- Before step 4b, or the FP-1, FP-2 and FP-9 become "options" of an entry called Fire Point.

Why out of the count and not only unconfirmed: an unconfirmed value still speaks when nothing in the
attribute is confirmed, and that is so for 43 of these 80 figures. Of 86 figures read value by value, 57
show a right value today, 61 would if every wrong one were unconfirmed, and 65 if it were out (8 would
show nothing). Both are upper bounds.

**Proof:** the controls are the gate. After it, the claims taken out are read: whose figure was it?
**Expected move:** at most 118 claims leave the count. No system gains a figure.

**No step that moves figures.** An earlier version of this plan had one. Of the 17 that name exactly
one other entry, that entry already holds the value in all 17, read from the same post.

### 4. Labels

Split by what a label does.

**4a. A plan and a one-off event are not confirmed as what the system can do.** The verifier already has a rule
for each, `attribute_words.plan` and `attribute_words.one_flight` (`src/entities/drone/statement-check.ts`). They
leave the figure unconfirmed and the page says "the report describes one flight". Two things are wrong:

- **The reader's vote lifts them.** It says that the post states the figure, which is true and beside the point. 88
  claims on 61 figures are confirmed that way: 20 by `one_flight`, 68 by `plan`.
- **They miss, and `plan` takes too much.** Neither holds any of the 5 events and the plan in the sample of
  200: `one_flight` looks only at range and endurance. Read quickly by the author, 18 or 19 of the 20 are one
  flight, but at least 34 of the 68 are no plan ("will buy Tomahawk missiles with a range of up to 2,500 km").

**Built 2026-12-30 with `deterministic-38`, by other work:** no vote lifts `one_flight`, which now reads speed and altitude
too, and a new rule, `attribute_words.planned_figure`, holds a figure the words beside it call planned. The wide `plan` can still
be voted past. Its own measure is in AGENTS.md, item 1.

**The rest, built 2026-12-31: a reader is asked what the figure is said of** (`src/entities/drone/figure-kind.ts`, hourly
job `verification:kind`, switch `figure_kind`). The rules miss most of them. 523 of the 2,062 confirmed headline
figures, in 242 posts that no earlier sample or rule had used, were read by readers who did not see the output:
33 are one occasion or a plan (6.3 %), and the rules had held 8 others in the same posts. They are worded in too many ways for a word
list ("hit a target at a range of more than 80 kilometres", "is planned to carry", "the 1,000-nautical-mile target").

- _The question_ was written once and not tuned on what scores it. DeepSeek found 15 of 19 on the earlier test
  sample and 15 of the 19 that the blind readers had found here; it took 2 of 112 and 1 of 142 properties for something else, GLM 3 and 1.
- _The gate_ is 174 figures with their text (`src/shared/infra/verification/figure-kind-cases.json`): 142 properties, 17 of
  them picked for being hard, and 32 occasions and plans. Only the properties decide. 13 of the 32 are there because a
  reader flagged them first, so how many it "saw" flatters it and gates nothing.
- _What it holds._ Both readers were tried on the confirmed headline figures. DeepSeek alone holds 100 of 2,062, and
  95 of them are one occasion or a plan when read with their passages (the author, not blind); the others are Molniya's "up to 30 km", the
  Kh-101's 200 kg of explosive, the FP-5's warhead, a design figure of Nocturn's and one that can be read either way. On the 1,539
  outside the 242 posts GLM holds 88 where DeepSeek holds 66, 62 the same. The 26 more are nearly all plans; 5 are not
  (three on Sapsan's 280 km, one on FP-2's 700 km, one on Molniya's altitude).
- _As the loop reads them_, never by a family that extracted the figure: 97 to 104 of the 2,013 it may ask about, by
  which reader has the better record. 36 to 44 of 1,005 headline figures lose their only confirmed value, and 21 to 25 of
  503 systems their only confirmed headline figure (UX2's record speed, ERAM's required range).
- _What it does not see:_ about one plan in three, mostly those the text calls planned far from the figure, and the 55
  confirmed figures with no extracting model on record, which it is not asked about.

The plan was: `one_flight` goes among the rules no vote lifts, and is widened to speed, distance flown and engagement range.
`plan` follows when it reads the words beside the figure and not anywhere in the sentence. Its hits are
counted and read again then. No label is stored
beside the verdict and `consensus()` is not changed: an unconfirmed value already gives way to a confirmed one,
and speaks with its reason when it is alone. An analyst's verdict still wins.

_With the reader's hold:_ they do not meet. A hold needs a verified claim that the reader contradicts. These are
uncertain by rule, and the reader supports them.

**Proof:** each kind ships on its own, on precision alone, since a wrong one takes a right confirmed figure away.
Every claim that loses its confirmation is read against its post, or 100 when there are more. **Stop** at more than
5 %. Nothing from the posts of the 163 or the 200 counts. What the rule misses is reported and stops nothing: a
reader who does not see the output goes through 600 confirmed claims, where about 18 are expected (6 of 200).
Under 10 of a kind is written as "not known".

**If the rules miss most events:** the second reader is asked the kind as a question of its own, only for
confirmed headline figures. Not in the reading it does now: a new instruction is a new `ENTAILMENT_VERSION`, which
asks the whole archive again and drops every control its votes rest on. The gate is real figures read by hand,
since it passes all 100 constructed events and none of the real. This is what was built.

**Expected move:** up to 6 of the 17 wrong in the sample of 200, so from 8.5 % towards 5.5 %. Up to 88 claims lose a
confirmation that the vote gave, and some systems a headline figure that was never one. Both are counted
before the merge.

**4b. `fit` and `condition` are shown, and change no count.** The dossier puts the label's words beside the values
that step 1 already lists: "87 km from a fighter, also 52 km from a UAV". Worked out
when read, from the stored quote, which has the words in 29 of the 34 cases. Nothing is stored. A value without words stays as it is.

Grouping `consensus()` by label, and a headline as a span, are not in this plan. They change every page for 34
of 2,422 figures, and at most 15 disputes could be avoided. They come back when a reading of about 30 labelled
figures has both ends right in 9 of 10, and a count shows that a figure someone sees would change.

**Proof:** 50 shown labels read against their posts; **stop** at more than 2 wrong. **Expected move:** none in the
numbers.

After 3a, 4a and 3b, draw a third sample of confirmed values, without the 200 of 2026-12-29, and give the
wrong ones per kind with their intervals. That is the score of the plan.

### 5. The dates of web pages (built 2026-12-30)

None of the 1,733 stored web pages has a publication date, and 812 claims are from pages we follow. Step 1's
"latest report" rests on dates.

- By rule, no model: `article:published_time` in a meta element, `datePublished` in JSON-LD, then a `time` element
  marked as the publication. A page that states none, or two that differ, stays without.
- The stored text has no markup (0 of 1,733), so a new page is read when it is fetched, and an old one is fetched
  again through `safe-fetch.server.ts`: pages with claims from sources we follow, a few per run.
- The date is the page's own word, so it is third-party text that decides which report speaks. One later
  than the day we first stored the page is refused, and one that is no whole date.

**Proof:** 50 dates read against their pages. **Stop** at more than 2 wrong. **Expected move:** none on the
scoreboard; the figures whose latest report changes are listed.

**What was built, and what the pages said.** `statedDate` (`src/shared/infra/sources/page-date.ts`) reads a page when it
is collected, and the sync asks the stored ones (`src/shared/infra/ingest/page-dates.server.ts`, switch `page_dates`, at most
10 a run, one ledger event a run, undo on the Ledger page). Three things differ from the draft above:

- JSON-LD counts only for an article. A page dated as a `WebPage` alone is a maker's or a register's product page, and the
  date is when it was made: aerocorner's MiG-21 page says 2020. For the same reason an article there with another address does not count, and a `time`
  element does only on a page that calls itself an article and not in a teaser, a menu or a comment.
- Defense Express marks its date only with the class `article-date`. It has 147 of the 233 pages, so that is read too.
- It prints Kyiv's day, tomorrow's from 22:00 UTC on: 2 of the first 19 were refused. A day may now be the one it is
  anywhere on earth when the page was stored.

All 233 pages of followed sources with a claim were fetched on 2026-12-30: 180 get a date, 50 state none that counts or hold another text now, and 3 could not be fetched. **Proof:** 53 dates of followed sources were read against the day the page prints, and none was
wrong. So were 81 on pages our own search had found; none was shown wrong, but about 20 of those print no day near the
headline, and three pages of one site state the same day (droneanddefense.com). 13 of the 180 were more than a year old when we stored
them.

**What moved:** 948 claims of 234 systems get a date, and 8 of 4,894 figures change. The Geran-2's warhead went from 90 to
52 kg: Kyiv Post's 90 kg is from February 2025 and its later "up to 80" from June 2026, and the older one spoke because
we read it two days later. DF-1 Roscherk's went from "at most 1.5" to 1.5 kg. The other six are unconfirmed or keep their number: Geran
(neutralised), SKAT 350M (role and range), Filin, Su-34 (losses) and L-39 Skyfox (units ordered).

Left: 180 pages that our own search found, with 1,961 claims, are not asked. They confirm nothing by themselves.

### Left out, and what would bring it back

- **Changes the text states** ("from 300 g to 500 g"), and with it the kind `earlier`: 4 of 163. Back at 20 such
  figures.
- **A lower limit for "sources disagree"**: 59 figures flagged at 20 % between sources, 24 at today's 60 %. Back
  when a reading shows that most of the added ones are real disagreements. The 60 % itself stays: the merge gate,
  the outlets' accuracy and the grounds of a contradiction share `toleranceFor`.
- **Tracing a figure back**: a post names its source for 733 figures, and we hold that figure for 10. Back at 100.
- **How it is known** beyond the maker's word: nothing stored says it. Back when something does.

## Changed after the reviews

**First and second (2026-12-29).** Taken: one count of sources; a blind reading of what step 3 fails, which led to
3a; what limits the hourly run; a test of what label rules miss; the paragraphs step 1 had made out of date. Not
taken: that a lower limit would make the verifier stricter. The checks that set a verdict
(`verification-*.ts`) do not read `toleranceFor`.

**Third (2026-12-30).** Taken: that CI does not see 3a; the reader's answers read before a rule was written, which
removed that rule; step 4 split by what a label does; steps 5 and 6 cut; an expected move for each step.
The switch, ledger and undo for labels went with the storing: no label is stored. Taken in its second round: a set
and a reason of their own for 3a, two readers, a record that closes the vote again, 4a on precision alone and
without `earlier`, and how step 5 reads a date. Not taken:

- A subject test for the other name. It places 31 of 349, and 2 of the 4 it fails among the 50 are right.
- Gating the kind of event on the `one_off` controls, or asking it in the present reading. See 4a, which gates it on real figures.
- "7 of 17" for 4a: it is 6. Sea Dart's other size is a `fit`, and the attribute's own label names the size.

## Taken from the other drafts, and not

**Taken from the first:** context on each claim, set before sources are counted; several values from one
post; partly known context kept as it is; replacement only when stated; its test cases. Its finding about re-reading is what step 1 fixes.

**Taken from the second:** the wrong date in the dossier; events as a kind of context; no new loop; a new
sample as the score.

**Not taken:**

- Model year as the first choice on the page. 4 of 163 cases state a change over time, so nearly
  everything would sit under "Unassigned". The page groups by what the sources state for that figure.
- Four counters and a table per figure. With one source in 84 % they would mostly say 1.
- A shadow mode before anything counts. A diff over the stored claims shows the same.
- A pilot on top speed. Range and load hold most of the cases.
- Taking the year-to-year case as solved by `src/entities/drone/figure-drift.ts`. It shows no change today
  and cannot show one under 60 %.
- The profile in the panel of one claim. The question is about the figure, so it goes in
  `src/features/dossier/figure-details.tsx`, and the panel keeps the claim's own checks.
- Building fits on `src/entities/drone/designation.ts`. It reads names ("Block II"), and a "90 kg warhead" is
  no name.
- A new sample before anything else. It was read on 2026-12-29.

## Cases the tests must cover

- One post with three missiles gives three values; row order and new ids change nothing.
- A later article about the older model does not replace the newer value.
- A label raises no source count and confirms nothing.
- A one-off value does not speak beside a confirmed one; alone it is unconfirmed and says why, also when the
  reader supports it.
- A claim an analyst confirmed speaks whatever its words.
- "Up to 50 km against Shaheds" on a jammer ends unconfirmed and is not confirmed by a vote until that is let
  through.

## Decided by the owner (2026-12-30)

Given in the session that reviewed this plan, and passed on from there.

1. **The word.** "Confirmed" stays the name of the state everywhere, and the line in the dossier says what it means.
   The catalogue filter, the briefing and the families page use the same word, and a second name for one state
   would read as two states.
2. **Step 3a.** The reader's vote may confirm the figures that come back, once both conditions there hold: the blind
   reading and the record on the `named_system` controls. Until then they are unconfirmed. No verifier rule takes a
   figure out of the count. The first condition held on 2026-12-30, the second does not yet.
