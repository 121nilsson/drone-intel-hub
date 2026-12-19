# Plan: verifier paths — a known-answer gate, a rule id, a loop that only brakes

Status 2026-12-19 (`deterministic-28`): steps 0 to 2 are built; step 3 is built on the server (the
loop, the hold, the report and the panel's server function, "As built" under step 3), and its
panel, dossier chip and Briefing line are not. `-27` changed the
statement check only and `-28` changed no state (it names the rules, and three identity details
say why the post path refused), so identity passes what it passed in `-26` and the table below
stands, with the corrections step 1 made to it ("As built" under step 1).
Delete this file when the last step is merged.

## Why

1. **No gate before merge measures the verifier against known answers.** A `VERIFIER_VERSION` bump
   re-verifies the whole catalogue on the next backfill, and `evaluation:probes` runs the
   extraction chain, not `verifyClaim`.
2. **Each verifier version was measured by a one-off script** for one path, when someone ran it
   (step 1 replaced it with `scripts/verifier-diff.ts`, which measures every claim and path).
3. **A stored verdict does not say which branch reached it.** The path is in the free-text
   `detail`; `IdentityDiagnosis.resolutionPath` exists only in the dry run. So nothing can count
   per path, hold one, or set the audit beside it.
4. **The confidences are hand-set and nothing reads them.** Identity passes at 0.8 (direct), 0.75
   (anchor), 0.6 (antecedent), 0.5 (post); `ClaimVerification.confidence` is read only by
   `conclude()` and `sameVerification()` (`src/entities/drone/verification-claim.ts`), and
   everything that steers reads `state`. This plan leaves them alone (see "Dropped"): what steers
   is whether a path may pass.

## What the spikes found

**On the git corpus (2026-12-18).** `diagnoseIdentity` was run on known answers built from
`eval-corpus.json`, `eval-catalog.json` and `mutateFixtures` (an ad hoc script that step 1
replaces with a committed module): 77 correct claims (a figure stated once, filed under the post's
system, its sentence as the quote) and 120 constructed errors (the same quote filed under a
sibling the post does not name, and the distractor variants).

| Identity path              | `deterministic-24` right / wrong    | `-25` right / wrong | `-26` right / wrong |
| -------------------------- | ----------------------------------- | ------------------- | ------------------- |
| pass `direct`              | 20 / 0                              | 20 / 0              | 20 / 0              |
| pass `post`                | 28 / 3                              | 11 / 1              | 11 / 0              |
| pass `antecedent`          | 6 / 0                               | 6 / 0               | 6 / 0               |
| pass `context_anchor`      | no cases (fixtures carry no anchor) | no cases            | no cases            |
| fail, another system named | 0 / 58 (see "As built")             | 0 / 58              | 0 / 58              |

- The subject reader in `deterministic-25` removed two of the three constructed errors the `post`
  path passed; `-26` removed the third (step 0).
- It also holds 17 correct figures uncertain that `deterministic-24` passed, among them "The
  quadcopter designed UAV has an endurance of 60 minutes ...", "The company lists a top speed of
  80 km/h ...", and Ukrainian bullet lines ("• Швидкість: до 150 км/год"). They go to the second
  reader; nothing measured that cost before the merge. Step 1 is what would have.
- A wrong-system case can fail or stay uncertain and nothing else: the post does not name the
  sibling, so no pass path is open to it. Of the 77 right quotes filed under a sibling, step 1
  finds 19 failed and 58 uncertain, not 58 failed. The 19 show the fail branch works; they say
  nothing about a pass path.
- With a 5 % budget and `errorRateUpperBound` (one-sided 95 %), a rate is shown within budget
  after 59 cases without an error, or 94 with one; 25 of 25 gives 11.3 %. It is proven over
  budget by 6 errors in 50, 7 in 60 or 10 in 100.

**With wording the corpus does not have (2026-12-19, `-27`).** One hand-built post ("Russia
launched Shahed-136 drones overnight. The warhead weighs 50 kg."), a sentence appended, the
sentence's figure filed under Shahed-136:

| Appended sentence                                                     | Identity             |
| --------------------------------------------------------------------- | -------------------- |
| "The Zarnitsa has a range of 56 km." (and "The Tyr has ...")          | passes, `post`       |
| "The Zarnitsa, which outranges the Shahed-136, has a range of 56 km." | passes, `direct`     |
| "Its rival, by contrast, has a range of 56 km."                       | passes, `antecedent` |
| "The Zarnitsa drone has a range of 56 km."                            | uncertain            |
| "For comparison, the Zarnitsa has a range of 56 km."                  | uncertain            |

Every pass path that has cases passes a constructed error (`context_anchor` had none; step 1
built them and it passes them too, the fourth gap). The zeros in the first table are the
corpus's doing: `sentence()` in `probe-mutations.ts` writes every distractor with "For
comparison", "Для порівняння" or "Для сравнения". The gaps:

- `post`: a name the catalogue does not hold or holds as too short to count (`distinctive()`
  wants four letters or a digit), with no class noun and no digit for the subject reader.
- `direct`: the sentence names this system, but not as its subject, and its subject is a name
  the catalogue does not hold or holds as too short (a catalogued one makes it "names both",
  uncertain).
- `antecedent`: a continuation word ("Its") opens a sentence about something else. "Its rival
  has a range of 56 km." passes as well; the mid-sentence "by contrast" is not what does it.
- `context_anchor` (found by step 1): a verbatim anchor sentence that names the system, then a
  sentence about a subject the catalogue does not hold ("The Zarnitsa has a range of 56 km.").
  The check asks that nothing between the anchor and the quote names another catalogued system
  or shifts the subject, and that sentence is the quote itself.

## Step 0: comparison openers (done, `deterministic-26`)

A sentence that opens by comparing or by a shift word is a subject shift, also after a bullet,
dash, quote, bracket or heading mark (`disqualifyingShift` in `verification-identity.ts`): "For
comparison", "By contrast", "Unlike", "Compared with", "As opposed to", "Для порівняння", "На
відміну від", "Порівняно з", "Для сравнения", "В отличие от", "По сравнению с". "Unlike its
predecessor, it has ..." is held too: the words after the comma cannot tell it from "Unlike the
Tyr with its 56 km range, it is slow", and a held figure only waits for the second reader.

Still open: the four gaps above. For short names, making them distinctive everywhere would match
"San" in "San Diego"; counting them only with a class noun or as a sentence's grammatical subject
are the options.

## Step 1: a known-answer gate for the verifier (built)

First, so that step 2, which touches every branch of every check, is done under it.

**In CI.**

- A pure module, `src/shared/infra/evaluation/verifier-known-answers.ts`, builds the cases from
  the git corpus and `mutateFixtures`, and never reads `verification_audit`. A right case is a
  figure stated once (`figureOccurrences`), filed under the post's system.
- **A wrong case is aimed at a path**: it is built from a right case that path passes, by a change
  that path could let through. New mutations, each in English, Ukrainian and Russian where the
  wording exists, one variant per figure instead of one per post:
  - `post`: a distractor with an invented name, with a catalogued short name, without an opener,
    with a mid-sentence "by contrast", as a bullet line, with the figure inside the contrast;
  - `direct`: this system named in the sentence of another subject's figure ("X, which outranges
    the Shahed-136, has ..."), X invented or a catalogued short name;
  - `antecedent`: a pronoun in place of the name (English only), then a subject shift between
    the name and the figure, and a continuation word that opens a sentence about something else;
  - `context_anchor`: a `contextAnchor` on a right case, then the same anchor before a figure
    that follows another subject.
- **Wrong-system (`wrongSystemFor`) and altered-figure (`alteredReading`) cases are invariants**,
  not part of any path's count: none may verify, and one that does fails the build.
- `src/test/fixtures/verifier-known-answers.baseline.json` holds **each case** with its state and
  its identity path (`resolutionPath`; since step 2 also the identity check's `rule` and
  `decidedBy`), and the wrong cases that
  verify today as known leaks. A test fails `npm run green` when a wrong case verifies that is
  not a known leak, or a right case that was verified no longer is. Counts per path would not do:
  a change that catches one error and lets another through leaves them equal.
- `npm run verifier:baseline` rewrites the file, which shows per case in the PR: the right cases
  a stricter rule now holds are its cost. It adds a known leak only for a case that is new in the
  same change, and refuses to turn a caught case into a leak; doing that by hand is making the
  verifier more lenient, which the review of the change looks for.
- The gaps of 2026-12-19 (and the fourth, `context_anchor`, which step 1 found) enter as known leaks. Closing one is its own change: a leak
  leaves the list, and the right cases it newly holds show beside it.
- The gate says caught or leaked per case, never "within budget". The corpus is 68 posts, cases
  from one post are not independent, and 59 posts without a leak are what a 5 % bound needs. The
  rate is step 3's, on real posts.

**Against the database, locally.** `scripts/verifier-diff.ts` (the old anaphora dry run, renamed
and widened): stored verdict against the new code's verdict for every claim, a
transition matrix (verified, uncertain, rejected) per path, language and attribute family, and a
stratified CSV sample from every changed cell, at most one claim per post as today. Read-only. It
warns when the stored verdicts are of mixed versions.

**As built** (`verifier-known-answers.ts`, `verifier-baseline.ts`, `scripts/verifier-baseline.ts`,
`src/test/verifier-known-answers.test.ts`, `scripts/verifier-diff.ts`). What the build showed, and
where it differs from the text above:

- The right cases are the 77 of the spike, to the figure (20 `direct`, 11 `post`, 6 `antecedent`,
  40 uncertain): of 81 figures stated once, four are in posts that name no system or several.
  The wrong-system invariants are 19 failed and 58 uncertain, not 58 failed. The spike's 120
  constructed errors are not reproducible from its description; step 1 builds 154 invariant and
  178 path-aimed wrong cases.
- The corpus has 50 English and 18 Ukrainian posts and no Russian one: the Russian wording is
  built and tested on a hand-made post, and no real Russian case is in the baseline.
- `antecedent` has six bases, all Ukrainian, so the three antecedent mutations are also built
  from a post whose figure sentence names the system (`direct`): the walk reads only the
  sentences before the figure, and the block begins with a sentence that names the system.
  `context_anchor` has no base of its own and takes `direct` ones.
- The probes' `LABELS` has no line for `speed.stated` and the dimensions, which are most of the
  Ukrainian figures; `verifier-known-answers.ts` keeps its own few lines for them.
- `npm run verifier:baseline` runs `npx tsx`: `tsx` is not a dependency (every script here
  fetches it on demand) and adding it would change `package-lock.json`.
- The script refuses more than written above, because every way round it was tried on the real
  baseline: a caught wrong case that is no longer built while its fixture is in the corpus and
  its right case is still verified (a renamed or dropped mutation, or a right case moving to
  another path), or a caught invariant that is no longer built; a case that changes kind; and a new leak whose right case is not new and does not have
  the same state and identity path as at the baseline. A mutation removed or renamed on purpose is
  an edit of the baseline by hand, which the review sees. A missing, unparseable or empty baseline
  is an error unless `--init` is given. Each case carries a short hash of its post, figure, quote,
  anchor and system, and an edited case shows as "case content changed". A new mutation over
  unchanged bases, and a stricter rule's cost, are still written freely: a right case the verifier
  now holds takes its caught wrong cases with it, without a hand edit.
- Known weaknesses of the right cases, left as the corpus has them: `5f42ec78` is a
  connection-loss speed filed under "Ukrinform", a news agency in the catalogue, and `1660ef39`
  and `82fe61e2` have identical text.
- A new mutation's name goes in `MUTATIONS`; step 3 builds on real posts from the same table
  (`build` takes a context, not a fixture), not from `buildKnownAnswerCases`, which reads
  fixtures.

## Step 2: a rule id on every check (built)

- New field `rule` on `VerificationCheck`; `id` stays as it is (stable per kind, used in
  comparisons). `ClaimVerification` gets `decidedBy`, set in `conclude()` so that `recheckBounds`
  carries it too: the rule of the first failed check; else of the first uncertain one, in check
  order; else, for a verified claim, of its identity check. Not "the weakest pass": that would
  read the hand-set confidences, and it is a tie for a directly named claim (the target and
  attribute-word passes are at 0.8, as `direct` is).
- `VerifierRule` is a closed union in `verification-rules.ts`, one value per code branch:
  `identity.direct`, `identity.anchor`, `identity.antecedent`, `identity.post`,
  `identity.other_named`, `identity.both_named`, `identity.blocked_by_other`,
  `identity.competitor_anchor`, `identity.subject_shift`, `identity.price` (the post path
  refuses `cost.unit`), `identity.post_names_this`, `identity.post_names_other`,
  `identity.no_name`, `identity.no_text` (and `identity.quote_not_located`, found in the build),
  and the same for the other kinds: `evidence_span`,
  `unit_dimension`, `bounds`, `target`, `value_in_quote`, `attribute_words` (whose branches are
  the altitude, speed and statement checks) and `image_text`. `subject_shift`, `price` and
  `competitor_anchor` end today in the last uncertain branch, under whatever the post names;
  `postLeadsTo` returned a boolean and had to say why (now `postRefusal`).
- Tests: the step 1 baseline is unchanged but for the rule added to each case (same `state`,
  `confidence` and `coverage` on every case), and every `VerifierRule` value is reached by at
  least one case.
- `sameVerification` compares `rule`, so the version is bumped and the backfill rewrites the
  catalogue (no AI tokens; the verifier is deterministic). A claim whose post has left the
  archive keeps its older verdict (`reverifiable` in `backfill.ts`) and so has no rule: step 3
  cannot hold it, and the panel says how many there are.
- `verification_audit` gets a `verifier_rule` column filled at draw (a new migration), like the
  reader's at-draw snapshot. Nothing that learns reads it.

**As built** (`verification-rules.ts`, `verification-claim.ts`, `verification-identity.ts`,
`migrations/047_audit_verifier_rule.sql`, `src/test/verifier-rules.test.ts`). Where it differs from
the text above:

- `VERIFIER_RULES` (the list the union is made from) is in `verification-rules.ts`, not in
  `verification-check.ts`, so that `types.ts` can name it. It holds 62 rules: evidence_span 6,
  unit_dimension 8, bounds 8, identity 15, target 3, value_in_quote 6, attribute_words 15 and
  image_text 1. `rule` is required by `check()` and optional on the stored check.
- More rules than the text lists, because the code tells more branches apart: the evidence check's
  three gaps (`post_gone`, `reference_import`, `no_source_post`), the unit check's reasons, the
  figure and the words reading of `value_in_quote`, each reason of the altitude, speed and
  statement checks, and `identity.quote_not_located` (a quote in no run of four sentences, which
  the evidence check can still find). Two identical bounds branches (an applied "implausible"
  fix and a plain miss) were one verdict and are one rule, `bounds.outside`.
- `ai_entailment`, `cross_source` and `reference` are in `VerificationKind` and nothing produces a
  check of those kinds, so they have no rule; one is added with its producer.
- The last uncertain identity branch has a fixed precedence, in the comment of
  `evaluateIdentity`: `blocked_by_other`, `competitor_anchor`, `post_names_other` (also when the
  post names this system too) or `no_name`, `price`, `quote_not_located`, `subject_shift`,
  `post_names_this`. The post path now says why it refused (`postRefusal`: a subject shift, or
  the system named only after the quote). The detail of the three new branches says why; nothing
  else was reworded, and `state`, `confidence` and `coverage` are as in `-27` for every input
  (compared on 3 381 inputs: the 444 known answers, 39 hand-built claims, each with and without
  the post, the image text and the quote).
- `decidedBy` is set in `conclude()` as written above, from the verdicts and never the
  confidences, and is dropped when the deciding check has no rule. For a claim whose identity
  passes by a path while another check holds it uncertain, `decidedBy` is that check's rule, not
  the path: 37 of the 239 baseline cases whose identity check passes are decided by
  `value_in_quote.figure_missing`. The identity check's own `rule` is what says which path it
  was. `recheckBounds` carries `decidedBy` and drops a stale one.
- The baseline file keeps `rule` (identity check) and `decidedBy` per case beside `state` and
  `path`. A baseline written before them is accepted once and filled in, as one without a content
  hash is; the same verdict reached by another rule shows as a drift.
- `verification_audit.verifier_rule` is written at draw (also by a retry, which copies it) and
  read by nothing.
- `scripts/verifier-diff.ts` keys its matrix by the identity rule of the new verdict and has a
  second one by `decidedBy`; `--path` takes a pass path or any rule.

## Step 3: the loop `verification:paths`, which only brakes

Nightly after `evaluation:probes`, switch `verifier_path_brake`, no tokens.

**What it measures.** Per pass path, up to 100 posts, one claim each whose identity check passes by
that path's rule (the check's own `rule`, not `decidedBy`, which names another check for a claim
that check holds uncertain), passing or held (one a post, as `planControls` draws). On each post the step 1 mutations
aimed at that path are built; the post leaks when any of them verifies. A path's rate is leaking
posts over posts drawn. It is the share of real posts on which a constructed error passes, **not
the path's error rate on real claims**: a wording the path cannot see leaks on nearly every
post, however rare that wording is in what people write. The verifier's own verdicts on real
claims are never taken as answers: that would be grading itself.

**One look a version.** A path is measured once per `VERIFIER_VERSION`, on a draw seeded by the
version and the rule, when it has at least 60 posts; under that it is "too few to tell" and
nothing is decided. A fresh draw every night would be a new test every night: at a true rate of
4 %, 10 leaks in 100 turn up in one run in 150, so in about one month in five, and the hold
would stay until the next version (`auditDecision` in `src/entities/drone/audit.ts` decides at
fixed draws for the same reason). The loop runs nightly and has work only for a path not yet
measured under the current version.

**What holds.** A mutation kind with a known leak on that path in the step 1 baseline is measured
and shown, and does not count towards a hold. CI already knows it, and counting it would hold
`post`, `antecedent`, `direct` and `context_anchor` in the first four runs as the code stands: every machine
verdict uncertain until the second reader has read it, which is deleting the four paths with
more steps. What counts is a leak of a kind the git corpus says the path catches: a fix fitted on
68 git posts that does not carry to real ones.

- **Hold** when that rate is proven over budget (`binomialUpperTail(posts, leaks, AUDIT_BUDGET)`
  under 0.05 in `src/entities/drone/audit.ts`: 7 of 60, 10 of 100). One path a run. Event
  `verifier_path_held` with the measurement; the ledger is the loop's only state, read as
  `src/shared/infra/evaluation/reread-hold.ts` reads its events.
- **How a hold reaches the claims.** The checks are not touched. The hourly `verification:run`
  applies the held set to stored verdicts: the identity check of a claim on a held path (rule and
  `pass`) gets the marker `held: true` and keeps its verdict, confidence, detail and `rule`,
  and `conclude()` counts a held pass as uncertain. Nothing is overwritten, so taking the marker
  off restores the verdict exactly, without the post: identity cannot be redone without it, and
  a claim whose post has left the archive is never re-verified. Today that run only looks at
  claims of an older version (`needsVerification`); it has to pass over every claim for this. A
  claim ingested on a held path (`verifyNewClaims`, four call sites in `shared/infra/ingest`) is
  verified for at most an hour. Browser storage has no ledger and runs its own backfill
  (`src/shared/infra/services.tsx`): no holds there.
- **Cost.** Before holding, the claims that would turn uncertain and the second reader's cost
  for them are counted against the daily ceiling; over it, the path is held anyway and
  `ops:notify` warns.
- **Release** (`verifier_path_released`) when a later version's measurement is within budget (no
  leak in 59 posts or more, at most one in 94 or more; hence up to 100). Nothing is released
  under the version that was held: its one look is spent, and a waiting period would add
  nothing. A kind that leaked keeps counting for that path until it is released, whatever the
  baseline says by then. A path whose rule the code no longer has is released as it is found.
  Released claims lose the marker in the next hourly run. The loop releases only what it held.
  Undo from the Ledger row; a path the owner released is not held again under the same version.
- Never makes a path more lenient than the code, never reads `verification_audit`, and is in the
  nightly invariants (see "As built" for what fits there and why the breaker does not).
- Follows the `autonomy-change` skill: switch, `SCHEDULED_TASKS` entry, `recordTaskRun`, both
  event kinds in the same change, a test that the switch off changes nothing, and
  `sameVerification` compares `held`.

**As built (server side, 2026-12-19).**

- **Which claims.** A claim is on path P when its identity check has rule P and the verdict
  `pass`: `passPathOf` in `src/entities/drone/verifier-paths.ts`. Machine claims of the
  current version only, no claim an image reading supplied, canonical entries as the hourly run
  verifies them.
- **The marker.** `VerificationCheck.held`, set and removed by `applyHeldSet`
  (`src/entities/drone/verification-held.ts`, pure). `conclude` counts a held pass as
  uncertain; `sameVerification` compares it; `recheckBounds` keeps it. No `VERIFIER_VERSION`
  bump. `verifyClaim` is hold-unaware, so a held path cannot make it more lenient.
- **The hourly run** (`verify.server.ts`) reads the held set from the ledger
  (`readHeldSet`) and applies it in the same pass as the backfill: a claim is written once,
  with its fresh verdict and its marker. It acts when only a marker has to change, needs no post
  for that, and also reaches the stored entries merged away (`backfillCatalogue`), which the
  catalogue view hides. Ingest is threaded too: `PipelineDeps.held` is set only by the server sync
  (`fetch-posts.server.ts` reads `readHeldSet()` once a run) and passed to `verifyNewClaims`,
  so a claim the sync adds on a held path is written held; `held` is plain parameter passing
  through the four call sites and `autoTriage`, with no server import in shared modules. The
  browser has no ledger: "no held set given" leaves markers
  alone, which is not "an empty set" (that takes them off). Switch off is the empty set, so the
  markers come off at the next run and come back when it is on.
- **The loop** (`src/shared/infra/evaluation/verifier-path-brake.server.ts`, task file
  `tasks/verification/paths.ts`, `verification:paths`, 02:53, switch `verifier_path_brake`).
  The decision is `verifier-path-brake.ts` (pure, from its own ledger events, as
  `reread-hold.ts`) and the measurement `verifier-path-measure.ts` (pure; the draw is a hash of
  version, rule and post id, read from the archive a batch at a time until 100 posts are usable).
  Order in a night: look at each path without a look under this version, release what a later
  version's look (tonight's too) finds within budget or whose rule is gone, then hold at most one
  path from the stored measurements, so a second path over budget is held the next night without
  a new look. A post is usable when a mutation can be built on one of its claims: a figure, a
  unit, wording for its attribute and the system's name in the post.
- **Who sees the hold.** A hold moves `verification.state`, so each reader of it is on one
  side. Without holds (`stateWithoutHolds`, what the code said), because they grade a producer:
  `countVerdicts` in `model-yield.ts` (model routes and their withdrawal), the extraction hint
  loop's verified count, the cost report's "claims verified", the relevance recovery's controls
  and `verifiedVerdicts` in `evaluation/reference.ts`. With the hold (uncertain), because they
  say what an analyst may trust or feed the second reader: `claimGrade` and consensus, coverage,
  analytics, the audit draw, the second reader's and the challenger's queues, the reader vote and
  the verifier controls. `outlet-accuracy` reads only `rejected`, which a hold never makes.
- **Two runs at once.** The loop re-reads the ledger right before it writes a hold or a release
  and skips the write when the path is already held (or the owner undid it) or already released.
  The evaluation lock is not used: it is one lock for every evaluation job. This narrows the
  window to the gap between that read and the write; a second hold row would not change the held
  set.
- **Known leaks** are a committed file written by `npm run verifier:baseline`
  (`src/shared/infra/evaluation/verifier-known-leaks.json`), and a test fails when it and the
  baseline disagree. Today only `post` has kinds that count (`post_invented_opener`,
  `post_short_opener`, `post_figure_in_contrast`); `direct`, `anchor` and `antecedent` are
  measured and shown, "nothing counts", and cannot be held. A missing entry makes the brake
  stricter, not more lenient.
- **Events.** `verifier_path_measured` (the one look, not a heartbeat), `verifier_path_held` (a
  notable event for `ops:notify`, the claim count first in its text; the measurement, the claims
  that turn uncertain and the second reader's cost against its daily ceiling in the payload),
  `verifier_path_released` (in `WITHDRAWAL_OF`, so the hold gets `reversed_by` and the
  finder report sees who ended it) and, beyond this plan, the heartbeat `verifier_paths_run`
  (one row a night), which is how the panel can say "too few to tell, N usable posts" when no
  measurement is recorded.
- **Cost.** The second reader's own estimate (`entailmentPrompt`, characters over
  `CHARS_PER_TOKEN`, `OUTPUT_RESERVE` a call) over the claims that turn uncertain, against
  `CEILING` and `usedToday` (`verifier-path-cost.ts`). It is an upper estimate: a claim the
  reader has already read is not read again. Over the ceiling the path is held anyway; if the
  estimate fails, the claim count is recorded and the payload says so.
- **Undo.** `undoVerifierPathHold` (`verifier-paths.functions.ts`) writes a release with the
  owner as actor. A button on the Ledger row is for the UI step: no Ledger row has one today.
- **Invariants and breaker.** The nightly invariants get `held_marker_stray`: a claim carries a
  marker that no held path allows. It has no owner, so it is reported, and the next hourly run is
  what fixes it; it can show once for an hour after an owner undo. The breaker is not wired: its
  cap counts reversals of what a loop applied, and this loop's normal end of a hold (a later
  version within budget) is a release, which would count against a healthy loop. The per-run cap
  is structural: one hold a night, at most four holds in all.
- **Measured against the audit.** `verifier-paths-status.server.ts` counts the answers of
  `verification_audit` by `verifier_rule` (rows of the audit role, answers a failed control
  voided left out), display only. The loop does not import it, and
  `src/test/verifier-path-brake-data.test.ts` fails if a loop module touches the audit.
  `fetchVerifierPaths` returns `VerifierPathsStatus` (`src/shared/contracts/verifier-paths.ts`).
- **Covered by doubles only:** the loop's ledger writes, the hourly run's writes, the undo and
  the SQL of the audit read (`a.verifier_rule` in `statusRows`): none ran on PostgreSQL.

**Decision for the owner.** Counting known leaks towards a hold is the other reading of "a loop
that holds a path that lets constructed errors through". It is one line in the loop, and it turns
the four paths off until their gaps are closed.

**Measured against the audit.** A report sets `verification_audit` answers per `verifier_rule`
beside the loop's rate, like `seed-agreement.server.ts`. It is the only reading of a path on real
claims. It writes and feeds nothing.

**UI.** A panel "Verifier paths" on the Autonomy page, on the pattern of
`verifier-controls-panel.tsx`: per path what it means in plain words, "constructed errors passed
on X of Y real posts" with its bound, _Within budget_ / _Over budget_ / _Too few to tell_ (no
percentage under 20), the known leaks by kind, what it steers (passing, or held since when and by
which measurement), how many claims it decides now and how many carry no rule, and the audit
beside it where there is one. The dossier's claim chip shows the path, and "held" when it is.
The Briefing gets one line.

## Dropped (2026-12-19)

The calibration table, the calibration and check halves, and a confidence taken from the table.
The 60 right cases a path was to have give 30 a half, and 0 errors in 30 is a bound of 9.5 %: no
path could be shown within a 5 % budget, and every path without an error would get the same
0.905, a number about how many cases were built. The share right among a path's passes also
follows the mix of right and wrong cases someone chose to build, not the path. And nothing reads
the confidence. The loop needs none of it.

## Order

1. Step 0.
2. Step 1 (known answers, mutations, per-case baseline, `verifier-diff.ts`).
3. Step 2 (rule id, `decidedBy`, migration). No behaviour change, shown by the gate.
4. Step 3 (the braking loop, audit report, panel).

## Risks

- A leak rate is about the mutations someone thought of, and they are in the repo: a fix can be
  fitted to them. A release says "no longer passes these", and the audit report is what runs
  beside it.
- The four wrong post-path verdicts found in real data so far (`-27`: an advance payment, a
  production timeline, a delivery year, a target) were statement errors. No identity mutation
  builds those; the `verifier-diff.ts` sample is what finds them.
- A hold of `direct` turns much of the catalogue uncertain at once: one path a run, the cost
  check, notify and undo.
- Step 2 bumps `VERIFIER_VERSION` and rewrites every claim's verdict. Step 3 does not: a verdict
  without the marker is not held.
- The corpus is small: 68 posts, 5 of them expecting no figure; of 107 expected figures 81 are
  stated exactly once and 26 are skipped (20 stated more than once, 6 that `figureOccurrences`
  does not find). Of the 81, 77 are right cases.
