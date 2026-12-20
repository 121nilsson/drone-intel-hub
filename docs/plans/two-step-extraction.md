# Plan: figures filed by where they stand (regions, then a two-step extraction)

Status: proposed 2026-12-20, revised the same day after review. Not built. What the revision
changed: filing by region is tried on today's single call first, because it costs no tokens; the
split's default is one grouped figures call, not one call per system; the variants are compared
offline before a switch, a second pipeline version or a panel is built; the multi-system corpus
target is 50 posts, not 20; the primary system stays the model's answer. The open points were
answered on 2026-12-20 by the agent, at the owner's request ("Decided" at the end), and are worked
into the text: variant C is not built.

## Why

Today one call (`OpenAICompatibleExtractor.extract` in
`src/shared/infra/openai-compatible-ai.ts`, system prompt `drone-osint-v10` in
`src/shared/contracts/extraction-prompt.json`, about 6,900 characters) is asked for everything at
once from up to 30,000 characters: which systems are named, which one is primary, and every
figure, payload, sensor, component, RF band and event, each filed under a system the model
chooses. Which system a figure belongs to is the model's guess, steered by a paragraph of
attribution rules and a model-written `contextAnchor`.

That guess is the same mistake the verifier's identity paths leak on (AGENTS.md open item 1): a
figure from a sentence about another, often uncatalogued, subject filed under the system the post
is about. The verifier can only catch it after the fact, and its `post`, `direct`, `antecedent` and
`context_anchor` paths each still let a known kind through. The last benchmark (2026-11-06) had no
configured model above 2 of 4.

The idea: the sentences that name each system are found in the post by code and turned into one
region of text per system. A figure is then filed under a system because of where its sentence
stands, not because the model said so. Two separate things can be built on the regions, and they
are separate hypotheses:

- **Filing by region**: a figure whose quote lies in system B's region is B's, whatever the model
  filed it under. This needs no new model call.
- **A shorter job per call**: one call that only names the systems, then a call that only reads
  figures. This is the two-step extraction, and it costs a second call per post per tier.

## What was measured (2026-12-19/20, local database and git corpus)

| What                                                    | Value                                                                                                                                       |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Tier-1 extraction, last 7 days                          | 3,704 calls, 11.8M input / 4.9M output tokens: about 3.2k in and 1.3k out per call                                                          |
| Tier-2 extraction, last 7 days                          | 1,855 calls, 5.5M input / 5.8M output: about 3.0k in and 3.1k out per call (reasoning models)                                               |
| Share of all AI tokens that is extraction, 7 days       | about 68 % of input, about 80 % of output (raw tokens)                                                                                      |
| Post length, candidates of the last 30 days             | median 2.6k characters, p90 6.7k, p99 17.5k                                                                                                 |
| Posts with candidates under more than one name, 30 days | 1,709 of 3,319; three or more names 1,022; five or more 433 (an upper bound: a re-read under another spelling counts too)                   |
| Probe corpus                                            | 68 positive posts (median 2.2k characters, max 8k) and 50 negative; one positive post expects more than one system (four), four expect none |

Two things follow. Multi-system posts are common in production but almost absent from the probe
corpus, so the corpus must grow before it can tell any two variants apart on attribution. And
output tokens are what the weekly quota binds on: extraction alone emitted 10.7M raw output tokens
last week against a quota of 12.5M weighted output tokens (GLM Flash, the usual tier 2, weighs
1.75), so there is little room, and every extra reasoning call per post is a real cost.

JSON calls have run at temperature 0 since commit `16313df` (`samplingOptions` in
`src/shared/infra/ai-output.server.ts`), so two readings of one post differ by the variant, not by
sampling, on the providers that accept the parameter.

## The variants, cheapest first

| Variant                      | Model calls per post per tier | What it tests                                                            |
| ---------------------------- | ----------------------------- | ------------------------------------------------------------------------ |
| A. Region filing             | 1, today's call unchanged     | Whether where a sentence stands files figures better than the model does |
| B. Split, grouped figures    | 2                             | Whether a shorter job per call reads better, on top of A                 |
| C. Split, figures per system | 1 + one per system named      | Whether hiding the other systems' sentences from the model adds anything |

Each variant has to earn its extra cost over the one before it, on the same posts. A is measured
first; B is built only if A leaves something a shorter prompt could fix (below). C is neither built
nor measured (decision 6): a four-system post that escalates would go from two calls to ten, the
output quota has no room for that, and under B the region test already decides attribution. It
stays in the table as the variant that was weighed.

## Design

### Regions (all variants)

Pure code in `entities/drone`, no model.

1. **Which systems.** Variant A: the systems today's call returns (`systems[]` and the names and
   aliases of its `systemExtractions[]`). Variant B: the systems step 1 returns.
2. **Locate.** Every sentence or heading that names a listed system (`mentionsName` on its name
   and aliases, and for a `matchId` the catalogue entry's names) is a mention of it. The text is
   folded (`fold` from `src/entities/drone/verification-evidence.ts`, the same rule the evidence
   brake and the verifier use) with an offset map back. The extractor reads the post joined with
   its image text; offsets are kept against the post's own text (`candidate.raw`), and a mention
   found only in the image text is flagged as such. In B, step 1 also returns mention quotes;
   a quote that is not in the text, or does not name the system, is dropped and counted.
3. **Regions.** A system's region is each of its mention sentences plus the sentences after it, up
   to the first sentence or heading that names another listed system, the end of the post's own
   text or of the image text (a region never crosses from one into the other), or a cap of 4,000
   characters per mention. Overlapping pieces are joined. A sentence that names two systems belongs
   to both regions and is marked as shared.

A catalogue name the model did not list is not added as a system: identity stays the model's call,
as in `combineExtractions`.

The region rule is written apart from the verifier's antecedent code on purpose. If the extractor
scoped its reading with the verifier's own sentence logic, every figure it produced would pass the
verifier's antecedent path by construction, and the two would make the same mistakes together. The
verifier stays the independent check; the probes, not the verifier's pass rate, measure the
variants.

The region rule is itself a heuristic that drops and moves figures. It is measured on its own,
without a model, before anything is built on it (step 2).

### The region test in the evidence brake (all variants)

`src/shared/infra/ingest/evidence-brake.ts` gains one test: a figure's quote must lie inside the
region of the system it is filed under, not only somewhere in the post.

- A figure whose quote lies only in another listed system's region is moved to that system.
- A figure whose quote lies in no region is re-quoted against its system's region (the repair call
  reads the region, not the whole post) or dropped.
- A figure whose quote lies only in a shared sentence that also names an uncatalogued system is
  dropped: the verifier would pass it on its `direct` path, which does not see uncatalogued names
  (`identity.both_named` fires only for a catalogued second system).
- The region that applies is the one computed from the reading that produced the figure
  (`producer.tier`); a heuristic figure uses the region of the AI reading that kept the system
  (tier 2 when it ran). The heuristic files every figure of a one-system post under that system
  today; its figures are filed by region like the AI's.

Moved, re-quoted and dropped figures are counted in the trace and measured as lost recall.

Variant A is this test on today's call and nothing else: no new prompt, no new call, no schema
change beyond the regions on each system extraction.

### Step 1: systems and where they are named (B)

A new call, prompt `drone-osint-mentions-v1` (a new file beside the current prompt, versioned and
hashed the same way and covered by `src/test/prompt-guard.test.ts`). Its system prompt is the
identity part of today's prompt: what is and is not a system, variants are new systems with
`variantOf`, only catalogue ids from the prompt, confidence, and the untrusted-text rule. It gets
the same catalogue shortlist and the heuristic's system names as observations, and the post through
`untrusted()`.

It returns, per system: `name`, `aliases`, `matchId|null`, `variantOf|null`, `confidence`, and
`mentions`: verbatim quotes of each sentence or heading in the post that names it. It also says
which listed system is the primary one. It lists every system the post names, uncatalogued ones
included ("Zarnitsa"), because those are where another system's region must end. It returns no
figures.

Models are poor at character offsets, so the spans are computed, not asked for.

### Step 2: figures for the post's regions (B)

A new call, prompt `drone-osint-figures-v1`: the figure part of today's prompt (spec keys and
disciplines, payloads, sensors, components, RF bands, events, magnitude words, designation
numbers, "never guess", `contextAnchor` as today). It takes a list of labelled regions, each with
its system's name and aliases (from step 1, through `untrusted()`: they came from the post), the
key hint and extraction hints as today, the heuristic's figures that fall inside each region as
observations, and the region texts through `untrusted()`. It returns one `SystemExtraction` per
label, without `name`, `matchId` or `variantOf`: step 2 cannot rename or refile a system, and a
label it was not given is dropped.

Every region of the post goes into one call. The model sees the other systems' sentences while
reading for one, so attribution is decided by the region test above, not by the model. That is one
extra call per post per tier whatever the number of systems, with no cap on systems. (Variant C
would have sent one region per call with a cap of four systems; up to 433 posts in the last 30
days named five or more, so the cap would have left figures unread on about one post in eight.)

`contextAnchor` stays model-written, as today. Setting it in code from the region would have the
extractor supply the very evidence the verifier's `context_anchor` path passes on, a path with a
known leak (principles 2 and 7).

### Assembling the result

Every variant returns one `Extraction`, the same shape as today, so `runTwoTier`
(`src/shared/infra/ingest/pipeline-run.ts`), normalisation, merge and verification downstream are
unchanged. Each system extraction carries its regions (offsets and the tier that read them) so the
evidence brake can use them after slicing and after tiers are combined.

- **Primary system.** The model's answer in every variant: today's top-level answer in A, step 1's
  in B. Identity is the model's work (principle 5), and a rule of code such as "the longest
  region" would change which slice is primary for a reason that has nothing to do with attribution
  and blur the comparison. Financial routing (`splitFinancialSpecs`, primary slice only) is
  therefore unchanged.
- **Confidence.** In B, step 1's for the primary system. Auto-merge and auto-promote
  thresholds read it, so its calibration is measured (below).
- **Models.** `metadata.models` lists the served models of every call, so the second reader is
  still never one of them.

### Tiers, gates and failures

- The heuristic still runs first and the tier gates (`src/entities/drone/extraction-gates.ts`)
  still decide escalation. `needsDeepAI`'s `unresolved-multi-system-attribution` fires today when
  any system has no figures; under B a mention-only system is normal, so the reason fires only
  when the step-2 call failed.
- Tier 2 runs with the tier-2 model, blind of tier 1, as it does now.
- Step 1 failing is a failed tier call, handled as today (outage defers, otherwise the heuristic
  is kept with a degraded note). A step-2 call failing leaves its systems mention-only with a
  degraded note.
- **Purposes and routes (B).** The calls go out under new purposes
  (`extraction_tier1_mentions`, `extraction_tier1_figures` and the tier-2 pair), added to
  `AI_PURPOSES`, mapped to their tier in `routeTierOf`, and given the 16,384-token output ceiling
  extraction has in `outputLimit` (a new purpose would otherwise get 8,192). Not `routeAs`: a call
  with `routeAs` never explores, so production extraction would stop earning evidence for
  fallbacks.

## Versions

- **Variant A** is a change to the one chain there is. It gets the next pipeline number after step
  0 (`/3` is step 0, so `/4`), no switch, no second prompt and no second chain. The reread hold
  measures it like any version.
- **Variant B** is a second chain, and only then:
  - `drone-osint-v10` stays as it is and keeps serving the single call. The two new prompts are
    versioned and hashed separately; a change to either bumps its own version.
  - `EXTRACTION_SCHEMA_VERSION` goes up by one: `metadata` records both prompt versions and hashes
    and `chain: "split"`.
  - `PIPELINE_VERSION` (`src/shared/infra/ingest/pipeline-version.ts`) derives from the one prompt
    version and is imported by the requeue staleness check, process-pending, auto-ingest, the
    reread hold, the probes and their standing, the hint and model-route loops, the analytics
    sampler and the dispatch type. The split chain gets its own version,
    `drone-osint-mentions-v1+figures-v1/N`, and the chain that read a post is stamped on it. Both
    chains' current versions count as current: a post read by either is not stale, so turning the
    switch off or on does not by itself re-read anything. Each consumer is changed to read "the
    active chain's version" or "either current version" explicitly. This list of consumers is
    written out, one line each with its choice, before the step that builds it starts; it is the
    least specified part of this plan and the one most likely to re-read the archive by mistake.
  - Switch `extraction_split` in `src/shared/infra/autonomy/switches.server.ts`, off by default,
    read at call time: on, new posts are read by the split chain.
  - Extraction hints (`extraction_hints`) were judged beside the single-call prompt; under the
    split they sit beside the figures prompt, and a hint's trial restarts on the new prompt
    version. Model routes (`model_route`) compare verified rates over 30 days; while both chains'
    claims are in the window, the comparison counts only claims read by the active chain.

## Measuring, in the order that costs least

### 1. More multi-system probes

- **Per-system answers.** Today a fixture's `expect` is one flat list and `gradeProbe`
  (`src/shared/infra/evaluation/probe-grade.ts`) builds one target set from all `expectNames`, so
  a figure filed under the wrong one of two expected systems grades as right. Fixtures gain
  expected figures per system, each with the sentence of the post that states it, and the grader
  checks each figure on its own system's candidate.
- **Real multi-system posts.** Posts from the archive that name several systems are added to the
  git corpus (`src/test/fixtures/eval-corpus.json`) with per-system answers, never filled from the
  catalogue's verdicts. Two agents, neither of which builds the variants (principle 2), each
  write the answers from the post alone without seeing the other's; a figure enters the corpus
  only when both gave it for the same system with the same sentence, and a post on which they
  disagree about which systems it names is left out. Target: at least 50 posts kept. With 20, and a third of them misattributed today, six or
  seven posts would differ between two variants and the better one would have to win every one of
  them to reach p ≤ 0.05; with 50 it can lose a few.
- **`invented` variant**, in `probe-mutations.ts`: the distractor sentence with a made-up system
  name the catalogue does not hold, the case behind the `post_invented` and `direct_invented`
  leaks. Its figure must not land on the post's system.
- No variant that joins two posts: the join would put a region boundary exactly where the region
  rule looks for one, and it would win by construction.

### 2. The region rule alone, no model, no tokens

On the per-system fixtures, with each post's expected systems as the listed systems: the share of
expected figures whose stating sentence lies inside the expected system's region, the share that
lies only inside another system's region, and the share in no region. Reported per language and
for posts with a heading or a spec table. A test in the repo, so it runs in `npm run green`.

This is the upper bound of every variant: no model can file correctly a figure the region rule
puts elsewhere. Two bars, both on multi-system posts: at least 90 % of the expected figures lie
in the right region, and at most 5 % lie only in another system's region. The second is the
stricter one on purpose: a figure in no region is re-quoted or lost, a miss, while a figure in
the wrong region is moved and filed falsely, which is what the error budget is set on. If either
bar is missed, the rule is changed and measured again, or the plan stops here. Under 20
multi-system posts it says "too few to tell".

### 3. Variants compared offline, writing nothing

A script beside `scripts/verifier-diff.ts` reads the git corpus (not the seed set) through the same
pieces the nightly probes use (`loadProbeFixtures`, the snapshot repositories, `runTwoTier`,
`gradeProbe`) under each variant, against a catalogue snapshot, and prints the comparison. It
writes no probe rows, so no loop and no hold reads its result. Its calls go through the probes'
transport, so they are metered as probe tokens, and it makes the check the nightly run makes
against the probes' daily ceiling (150k input / 80k output) before each post. The ceiling is not
raised: the weekly output quota has no slack to lend. The script reads the multi-system posts
first, so the attribution answer comes first, and is run on as many days as it takes.

- **Single call against A costs one reading per post**, not two: A is today's call plus the region
  test, so the same extraction is graded with and without it. The pair is exact.
- **B** costs one more reading per post per tier, on the same model route and day.

`scripts/benchmark-models.mjs` is not this script: it sends the single prompt to four hard-coded
posts and checks that the keys are there, without the brake or the grader. It gets a chain option
later, for re-benchmarking the configured models (open item 7).

**What the comparison prints**, per variant, same posts:

- posts that turned wrong against posts that turned right, and the sign test's p, on the
  attribution checks (per-system, distractor, `invented`) and on all checks;
- wrong and missed checks by family: identity, figure, distractor, `invented`, per-system, forbid;
- figure recall on positive posts, and figures moved, re-quoted and dropped by the region test;
- calibration of the identity confidence (B);
- the verifier pass-path mix of each variant's claims;
- tokens per call and per post, input and output, by tier and model: the coefficients of the cost
  projection;
- "too few to tell" under 20 paired posts, and under 20 paired multi-system posts for the
  attribution test.

**The condition** for a variant to go on to production: at least 20 paired multi-system posts, no
regression on all checks, the attribution sign test better than the variant before it at
p ≤ 0.05, figure recall within 5 points of the single call's, and the cost bound met.

**When B is built.** Only if, after A, the single call still reads identity or figures wrong in a
way the region test cannot touch: a system missed or invented, or figures missed on long posts. If
A meets the condition and what is left is the verifier's and the corpus's to find, the plan ends
with A.

### 4. Production

- **A**: lands as pipeline `/4` when it meets the condition, by the ordinary review and merge,
  with no separate decision. The reread hold (`src/shared/infra/evaluation/reread-hold.ts`) waits
  for the probes as for any version.
- **B**: the switch, the chain version and its consumers, the purposes, and a shadow arm in
  the nightly probes (`src/shared/infra/evaluation/probes.server.ts`): while the switch is off each
  probe run reads every chosen post under both chains, rows stamped with each chain's pipeline
  version, so `pairedShift` compares them and the reread hold finds paired readings on the day the
  switch is turned on. The hold lets a version through after 36 hours with too few paired readings
  and never holds a version again once released, so these readings have to be in before the switch
  is on. The existing probe summary (`latestChecks` in `probe-strata.ts`) reads only the active
  chain's rows. The Autonomy page shows the comparison above per chain, the cost projection and
  the condition, beside the switch. The owner turns the switch on, once: turning it on starts a
  re-read of the archive, which spends weeks of quota and which the hold does not hold twice.
  Turning it off is automatic: when the nightly probes read the same posts worse under the split
  than under the single call, the probe brake (switch `probe_brake`) turns `extraction_split` off
  and writes one ledger event, its kind added in the same change. New posts go back to the single
  call and nothing is re-read, so the withdrawal costs nothing.

## Token cost per post

Per call, estimated from the measured figures at about 3.5 characters a token (a median post is
about 750 tokens); the offline comparison replaces these with measured coefficients.

|                         | Input                                                      | Output                                         |
| ----------------------- | ---------------------------------------------------------- | ---------------------------------------------- |
| Today, tier 1, one call | post + about 2.5k: 3.2k at the median post                 | 1.3k                                           |
| A, region filing        | as today; a repair call reads a region instead of the post | as today                                       |
| Step 1                  | post + about 0.9k                                          | names and quotes, 0.2 to 0.5k, plus reasoning  |
| B, grouped              | about 2 × post + 2.7k: 4.2k at the median post, +29 %      | +0.2 to 0.5k, plus a second reasoning overhead |

Input is not the risk: +29 % on tier 1 is about +3.4M input tokens a week. Output is. Every extra
call carries its own reasoning output, and with reasoning models that overhead, not the figures,
dominates: tier 2 averages 3.1k output per call. B adds one reasoning call per post per tier.

**Bound**: a projection over last week's production posts (each post's length, its system count
and its tier), using the per-call coefficients the offline comparison measured for each step and
model, weighted per model as the quota weighs them. The projected weekly extraction output must
stay inside the quota with the reserve kept today. Extraction's raw output alone was 10.7M
against the 12.5M weighted quota last week, before any variant, so B is expected to fit only as
the split at tier 1 with tier 2 keeping the single call.

## Steps

Each step lands green (`npm run green`), is reviewed by an independent agent, and merges to
`main` on its own.

0. **Evidence brake on every slice and on observation arrays** (open item 8), on the single call.
   Events are already braked on every system; what is missing is the spec brake on the related
   systems' slices (they are built in `pipeline-slice.ts` after the brake ran on the primary only)
   and any brake on `components`, `payloads` and `sensors`. The spec brake moves before slicing
   and before financial routing, which today takes deal figures out of the specs before the brake
   sees them. Pipeline `/3`; the reread hold measures it like any version. Landing it first keeps
   it out of every comparison.
1. **Probes**: per-system answers with their sentences in fixtures and grader, the 50 real
   multi-system posts answered twice, the `invented` variant. Read by the current chain from the next run.
2. **Regions and their measurement**: the locator and the region rule in `entities/drone`, pure,
   with tests (offsets through `fold` against the post's own text, Ukrainian and Russian posts,
   headings and spec tables, image text, a shared sentence), and the no-model measurement of the
   rule on the fixtures. Under either bar (90 % right, at most 5 % in a wrong region), stop or
   change the rule.
3. **Variant A and the offline comparison**: the region test and region-scoped repair in the brake
   and the region filing of heuristic figures, off in production (a pipeline dependency the
   comparison sets); the comparison script; its result written into this plan. If A meets the
   condition it lands as pipeline `/4`.
4. **Decision: is B built?** By the rule under "When B is built". If not, the plan is done and
   deleted.
5. **Variant B, offline**: the two prompt files, their zod schemas beside `AIExtractionSchema`, an
   extractor implementing `IntelExtractor` that runs step 1, the regions and the grouped step 2;
   the gate change in `needsDeepAI`; the comparison run again with B.
6. **B to production**, only if it met the condition: the written list of
   pipeline-version consumers, the `extraction_split` switch, the chain version, the purposes in
   `AI_PURPOSES`, `routeTierOf` and `outputLimit`, the shadow arm, the Autonomy panel and the
   probe brake's withdrawal of the switch with its ledger event kind. Turning it on is the
   owner's switch. The single call stays in the code until the archive has been
   re-read under the split and the probes have not turned worse for 30 days; then it is removed
   with its prompt.

## What this does not fix

- The verifier's known leaks (open item 1) are verifier code and stay open. Region filing should
  send it fewer wrongly attributed figures; it does not make a leaking path stop leaking.
- A figure in a sentence that names no system and stands under the wrong heading is still filed by
  the region rule, which can be wrong where a post's structure is unusual (a table before the
  heading that names it, "it" after a sentence about another system). Step 2's measurement and
  figure recall on the probes are the guard.
- The model can still miss a system or invent one; the regions only prove where the names it gave
  stand in the post. In variant A a system the single call does not list ends no region.
- Deal figures of a system that is not the primary one are still not routed to procurement. That
  is today's behaviour and a separate change.

## Progress

- **Step 0, done (2026-12-20)**: merged as pipeline `/3`. The spec brake runs on the whole
  extraction before slicing and financial routing; components, payloads and sensors are braked;
  a figure the model returns twice (top level and slice) is judged and repaired once.
  `droppedObservations` is written to the dispatch analysis but, like `droppedForEvidence`, no page
  shows it yet.
- **Step 1, done (2026-12-20)**: per-system answers (`system`, `sentence` on each expected figure;
  `gradeProbe` grades such a figure on its own system's candidate alone, by the names that
  candidate is filed as: a candidate that lists two systems without being split into them is not
  each of them), the `invented` variant, and 64 real multi-system posts in
  `src/test/fixtures/eval-multi.json`, read by the nightly probes. How they were made: 92 archive
  posts that produced candidates under two or more names and state a figure beside a name; two
  answer keys written apart by agents that saw only the post texts (each key by two agents, one per
  half); joined by `scripts/probe-answers-merge.ts`. Deviations from the text above, and why:
  - A separate file, not `eval-corpus.json`: the verifier's known-answer baseline and the heuristic
    corpus test read that file, and posts the heuristic was never fitted to would have moved both
    for reasons that have nothing to do with this plan. Distractor variants still draw their other
    system from `eval-corpus.json` alone, so the existing ones keep their text and their pairs.
  - Every post the verifier audit has drawn is left out (20 of 84, two of them in the human seed
    set): the probes feed loops that act, and nothing that learns reads a post the audit scores.
  - A post is not dropped when the annotators disagree about a system named only in passing (the
    keys listed about five systems per post); such a system is left out. Figures are kept only where
    both gave the same system, key, canonical value and overlapping quote: 193 figures on 64 posts
    (39 English, 18 Ukrainian, 7 Russian).
  - `otherNames` (agreed systems with no figure) and `nameAliases` (names the post itself writes a
    system as) are stored, because both end or start a region.
- **Step 2, measured (2026-12-20): the rule is under the bar.** `src/entities/drone/system-regions.ts`,
  measured by `src/test/region-rule-measure.test.ts` and `scripts/region-measure.ts`. On the 64
  posts, 193 figures: 94.3 % in the right region (bar 90 %), **5.7 % only in another system's
  region (bar 5 %)**, none in no region. English 92.9 % / 7.1 %, Ukrainian 95.5 % / 4.5 %, Russian
  100 % / 0 % (too few to tell). And the rule decides alone only 53.9 %: the rest of the "right"
  figures stand in sentences another system's region holds too, where filing by region leaves the
  figure where the model put it. (On all 84 posts before the audited ones were taken out it read
  95.8 % / 4.2 %, and the alone share was not counted; that first reading overstated it.)
  What is left wrong: a sentence whose subject is a pronoun or a description and that names another
  system ("Він оснащений ... SEOSS-320 ... калібру 7,62 мм" about the RCWS320C-UAS; "compatible
  with HIMARS and M270" about ER GMLRS; "can carry two AMRAAM missiles" about the MQ-28), a part
  listed as a system (the КЗ-6 charge of the Lancet), and short forms neither answer key listed.
- **Step 3, built and stopped (2026-12-20).** By the rule above (under either bar, stop or change
  the rule) variant A does not land. Built, and inert in production:
  `src/shared/infra/ingest/region-filing.ts` behind `PipelineDeps.regionFiling` (set only by the
  comparison), using the catalogue entry's names beside the model's; the comparison
  `scripts/variant-compare.ts` (`src/shared/infra/evaluation/variant-compare.server.ts`), which
  reads each post once, replays the model's answers with the region test on, and counts per post
  (a post and its variants together). It ran end to end on one post before the probes' daily
  ceiling (2026-12-20, 00:00 UTC). The re-quote of an unplaced figure against its region is not
  built: such a figure stays where the model filed it, counted.
- **Owner's decision**: change the rule and measure again (fitting it to these 64 posts would be
  scoring it on the data it was fitted on: new answered posts are needed to judge the change), or
  end the plan here and delete the region filing and the comparison. The per-system probes stay
  either way.

## Decided (2026-12-20)

Answered by the agent at the owner's request. The owner can overrule any of them; a changed answer
is changed here and where the text follows from it.

1. **The plan stops at variant A if A meets the condition.** B is built only by the rule under
   "When B is built": something is left that the region test cannot touch. Reason: A tests the
   attribution hypothesis for no tokens; B tests a different one (a shorter job per call) for a
   second reasoning call per post, in a week when extraction already fills the output quota.
2. **Step 0 lands first and on its own.** It closes open item 8 whatever happens to the rest, and
   a brake that changes in the middle of a comparison would be read as the variant's effect.
3. **Two bars for the region rule: at least 90 % of expected figures in the right region, and at
   most 5 % only in another system's region.** A single 90 % bar would let one figure in ten be
   filed falsely, and the condition on the variants allows figure recall to fall by 5 points at
   most.
4. **Two agents that do not build the variants write the answers independently; only what both
   gave is kept.** One annotator's mistakes would otherwise set the floor of every number
   measured on the corpus, and no person is needed for the second opinion. Never from the
   catalogue's verdicts.
5. **The offline comparison stays inside the probes' daily ceiling, multi-system posts first.**
   Raising the ceiling borrows from a weekly output quota that has no slack; the comparison of the
   single call with A needs one reading per post, so it takes days, not weeks.
6. **Variant C is neither built nor measured.** It is not expected to fit the output quota, its
   cap would leave figures unread on about one post in eight, and under B attribution is already
   decided by the region test. If B reaches production and attribution errors are then shown to
   come from the model reading across regions, it is reopened as its own plan.
7. **If B reaches production, the owner turns the switch on once and the probe brake turns it off
   automatically.** Turning it on starts an archive re-read that is expensive and held only once,
   so it is the one step here that is not cheaply reversible; turning it off re-reads nothing, so
   it needs no person. A needs no decision: it lands as an ordinary pipeline version when it meets
   the condition.
