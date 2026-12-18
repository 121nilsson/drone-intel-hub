# Plan: verifier paths — a rule id, a known-answer gate, a loop that only brakes

Status 2026-12-18 (`deterministic-26`): step 0 is built; steps 1 to 3 are not.
Delete this file when the last step is merged.

## Why

1. **Nothing reads the confidence.** `ClaimVerification.confidence` is read only by `conclude()`
   and `sameVerification()` (`src/entities/drone/verification-claim.ts`); everything that steers
   reads `state`. Calibrating the numbers changes nothing until they steer something, so step 3
   ties them to whether a path may pass.
2. **The confidences are hand-set.** Identity passes at 0.8 (direct), 0.75 (anchor), 0.6
   (antecedent), 0.5 (post), whatever the paths actually get right.
3. **Each verifier version is measured by a one-off script** (`scripts/verify-anaphora-dryrun.ts`),
   for one path, when someone runs it.
4. **A `VERIFIER_VERSION` bump re-verifies the whole catalogue** on the next backfill, and no gate
   before merge measures the verifier against known answers: `evaluation:probes` runs the
   extraction chain, not `verifyClaim`.

## What a spike found

`diagnoseIdentity` was run on known answers built from the git corpus (`eval-corpus.json`,
`eval-catalog.json`, `mutateFixtures`; an ad hoc script that step 2 replaces with a committed
module): 77 correct claims (a figure stated once, filed under the
post's system, its sentence as the quote) and 120 constructed errors (the same quote filed under a
sibling the post does not name, and the distractor variants).

| Identity path              | `deterministic-24` right / wrong    | `-25` right / wrong | `-26` right / wrong |
| -------------------------- | ----------------------------------- | ------------------- | ------------------- |
| pass `direct`              | 20 / 0                              | 20 / 0              | 20 / 0              |
| pass `post`                | 28 / 3                              | 11 / 1              | 11 / 0              |
| pass `antecedent`          | 6 / 0                               | 6 / 0               | 6 / 0               |
| pass `context_anchor`      | no cases (fixtures carry no anchor) | no cases            | no cases            |
| fail, another system named | 0 / 58                              | 0 / 58              | 0 / 58              |

- The subject reader in `deterministic-25` removed two of the three constructed errors the `post`
  path passed. The one left is "For comparison, the Tyr has a range of 56 km.": "Tyr" is shorter
  than four letters, so `distinctive()` does not count it as another system, and the sentence has
  no class noun for the subject reader to place. A system the catalogue does not hold, named
  without a class noun, passes the same way.
- It also holds 17 correct figures uncertain that `deterministic-24` passed, among them "The
  quadcopter designed UAV has an endurance of 60 minutes ...", "The company lists a top speed of
  80 km/h ...", and Ukrainian bullet lines ("• Швидкість: до 150 км/год"). They go to the second
  reader; nothing measured that cost before the merge. Step 2 is what would have.
- With a 5 % budget and `errorRateUpperBound` (one-sided 95 %), a path needs 59 cases without an
  error to be shown within budget. 25 of 25 gives 11.3 %. No path has that many known answers.

## Step 0: comparison openers (done, `deterministic-26`)

A sentence that opens by comparing or by a shift word is a subject shift, also after a bullet,
dash, quote, bracket or heading mark (`disqualifyingShift` in `verification-identity.ts`): "For
comparison", "By contrast", "Unlike", "Compared with", "As opposed to", "Для порівняння", "На
відміну від", "Порівняно з", "Для сравнения", "В отличие от", "По сравнению с". "Unlike its
predecessor, it has ..." is held too: the words after the comma cannot tell it from "Unlike the
Tyr with its 56 km range, it is slow", and a held figure only waits for the second reader.

On the git known answers the `post` path now passes 11 correct figures and no constructed error,
and no correct figure changed. That zero overstates the fix: `sentence()` in `probe-mutations.ts`
writes every distractor with "For comparison", "Для порівняння" or "Для сравнения", and "The Tyr
has a range of 56 km." without an opener still passes. Step 2 must vary the distractor wording
(no opener, a mid-sentence "by contrast", a bullet line, a figure inside the contrast).

Still open: a name under four letters with no class noun ("Tyr", "San") is not seen as another
system. Making short names distinctive everywhere would match "San" in "San Diego"; counting them
only with a class noun or as a sentence's grammatical subject are the options.

## Step 1: a rule id on every check

- New field `rule` on `VerificationCheck`; `id` stays as it is (stable per kind, used in
  comparisons). `ClaimVerification` gets `decidedBy`: the rule of the check that decided the state
  (the first fail, else the weakest pass or uncertain).
- `VerifierRule` is a closed union in `verification-check.ts`, one value per code branch:
  `identity.direct`, `identity.anchor`, `identity.antecedent`, `identity.post`,
  `identity.other_named`, `identity.both_named`, `identity.blocked_by_other`,
  `identity.subject_shift` (today shown as "the post names this one"; split out from the block
  reasons), `identity.post_names_this`, `identity.post_names_other`,
  `identity.no_name`, `identity.no_text`, and the same for evidence, unit, bounds, target,
  value_in_quote, attribute_words, statement and image_text. `IdentityDiagnosis.resolutionPath`
  already names the identity passes.
- Tests: the whole git corpus verified before and after has identical `state`, `confidence` and
  `coverage`; every `VerifierRule` value is reached by at least one case.
- `sameVerification` compares `rule`, so the version is bumped and the backfill rewrites the
  catalogue (no AI tokens; the verifier is deterministic).
- `verification_audit` gets a `verifier_rule` column filled at draw (a new migration), like the
  reader's at-draw snapshot. Nothing that learns reads it.

## Step 2: a known-answer gate for the verifier

**In CI.**

- A pure module, `src/shared/infra/evaluation/verifier-known-answers.ts`, builds the cases from
  the git corpus and `mutateFixtures`, and never reads `verification_audit`: right (a figure
  stated once, via `figureOccurrences`), wrong system (`wrongSystemFor`), distractor, altered
  figure (`alteredReading`).
- New mutations aimed at the paths, until each pass path has at least 60 right and 20 wrong
  cases: a pronoun in place of the name (English only), a `contextAnchor`, a subject shift before
  the figure, a distractor with an invented name, and one variant per figure instead of one per
  post.
- `src/test/fixtures/verifier-known-answers.baseline.json` holds, per rule, how many right and
  wrong cases pass, stay uncertain and fail. A test fails `npm run green` when a rule passes more
  wrong cases or fewer right ones than the baseline. `npm run verifier:baseline` rewrites it, which
  shows as a diff in the PR.
- Variants of one post always fall in the same half (step 3).

**Against the database, locally.** `scripts/verify-anaphora-dryrun.ts` becomes
`scripts/verifier-diff.ts`: stored verdict against the new code's verdict for every claim, a
transition matrix (verified, uncertain, rejected) per rule, language and attribute family, and a
stratified CSV sample from every changed cell. Read-only, as today. It warns when the stored
verdicts are of mixed versions.

## Step 3: calibration that steers

**Table.** The known answers are split by a hash of the fixture id into a calibration half and a
check half. `scripts/calibrate-verifier.ts` counts per rule on the calibration half (decided,
errors, `errorRateUpperBound`; within, over, or too few under `STRATUM_MIN`) and writes the
committed file `src/entities/drone/verifier-calibration.json`. A test regenerates it and fails on
a difference. The check half only shows whether the table holds.

**Confidence.** A pass takes its rule's lower bound of the share right. With too few cases it
keeps today's constant, marked `calibrated: false`.

**The loop: `verification:paths`, which only brakes.** Nightly after `evaluation:probes`, switch
`verifier_path_brake`, no tokens.

- Up to 50 real claims a pass path passes are drawn, and from each, cases wrong by construction
  are built on the real post: a comparison sentence with another catalogued system's figure filed
  under this one, a subject shift before the quote, the quote filed under a sibling the post does
  not name, an altered figure. The path must pass none of them. The verifier's own verdicts on real
  claims are never taken as answers: that would be grading itself.
- **Hold**: when the lower error bound of a path is over budget, the path returns `uncertain`
  ("held: cases wrong by construction pass this path too often"). The verifier stays pure: held
  paths are passed in as `heldPaths`, and the backfill redoes only the claims whose `decidedBy`
  is that path. Event `verifier_path_held` with the measurement; the ledger is the loop's only
  state; one path a run. Before holding, the claims that would turn uncertain and the second
  reader's cost for them are counted against the daily ceiling; over it, the path is held anyway
  and `ops:notify` warns.
- **Release** (`verifier_path_released`) when the upper error bound on fresh cases is within
  budget, at the earliest 7 days later and after `VERIFIER_VERSION` changed. The loop releases only
  what it held. Undo from the Ledger row; a path the owner released is not held again under the
  same version.
- Never makes a path more lenient than the code, never reads `verification_audit` or the check
  half, and is in the nightly invariants and breaker.
- Follows the `autonomy-change` skill: switch, `SCHEDULED_TASKS` entry, `recordTaskRun`, both
  event kinds in the same change, a test that the switch off changes nothing.

**Measured against the audit.** A report sets `verification_audit` answers per `verifier_rule`
beside the table's estimate, like `seed-agreement.server.ts`. It writes and feeds nothing.

**UI.** A panel "Verifier paths" on the Autonomy page, on the pattern of
`verifier-controls-panel.tsx`: per rule what it means in plain words, what it is measured against,
"X of Y right" with the lower bound, _Within budget_ / _Over budget_ / _Too few to tell_ (no
percentage under 20), what it steers (passes, held), how many claims it decides now, and the audit
beside it where there is one. The dossier's claim chip shows the path and its "X of Y". The
Briefing gets one line.

## Order

1. Step 0.
2. Step 1 (rule id, `decidedBy`, migration). No behaviour change.
3. Step 2 (known answers, mutations, baseline test, `verifier-diff.ts`).
4. Step 3 (table, confidence, the braking loop, audit report, panel).

## Risks

- Constructed cases are kinder than real posts: they hold the error patterns someone thought of.
  That is why the loop only brakes and the audit report runs beside it.
- Holding `direct` would turn much of the catalogue uncertain at once: one path a run, the cost
  check, notify and undo.
- Each step bumps `VERIFIER_VERSION` and rewrites every claim's verdict.
- The corpus is small: 68 posts, 5 without a catalogued system, 26 figures stated more than once
  and skipped.
