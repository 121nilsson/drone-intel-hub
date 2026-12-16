# Extraction model plan

Status, 2026-12-11: plan, nothing built. Roadmap item "Find a better extraction model" (High).
Every statement about the code below was checked against `main` on 2026-12-11; revision 2 takes in
an outside review (eight findings, all confirmed against the code). Every step runs without a
person in its loop; the owner picks the configuration at the end, by editing environment
variables.

**Scope (owner, 2026-12-11).** The paid provider is DeepRelay, with two models:
`deeprelay/deepseek-v4.1-flash` and `deeprelay/glm-5.3-flash`, the second at 1.75 times the token
cost. The plan gets the most out of these two first. Other providers are a later step, only if
neither clears the bar.

## Why

Most of the noise an outside review found in the dossiers starts at extraction: qualitative phrases
filed as figures ("не больше метра", "высокая"), the same warhead or sensor in three inflected
forms, variants filed under the family. Everything downstream - the evidence brake, the verifier,
consensus, the identity loops - cleans up after the extractor. A better extraction lifts all of
them at once.

## Where it stands

- **Prompt.** `drone-osint-v8` in `src/shared/contracts/extraction-prompt.json` (about 4,500
  characters). `src/test/prompt-guard.test.ts` pins the version together with the prompt's hash,
  so the text cannot change without both being bumped.
- **The production flow** (`runTwoTier`, `src/shared/infra/ingest/pipeline-run.ts`). The heuristic
  reads the post first (`heuristicFirst`); `needsFastAI` decides from its result whether tier 1 is
  called at all. Tier 1 is given the heuristic's extraction as context, and `combineExtractions`
  merges the two. `needsDeepAI` then decides from the combined result whether tier 2 is called, and
  tier 2 is given that combined extraction as context. A model choice therefore changes which calls
  happen, not only what one call returns.
- **Escalation to tier 2** (`needsDeepAI`, `src/entities/drone/extraction-gates.ts`) happens on low
  combined confidence, on a multi-system post whose figures were not attributed to each system,
  and on conflicting identity (a system matched to the catalogue and also named a variant). It is a
  second call after tier 1, with a longer input.
- **Routing.** Providers are always tried in priority order, and DeepRelay has the highest
  priority, so with its key set it answers first. The tier routes in
  `src/shared/infra/ai-providers.ts` (`AI_TIER1_PRIMARY` and friends) are not consulted for
  ordering. Each tier's model on DeepRelay is `DEEPRELAY_TIER1_MODEL` and `DEEPRELAY_TIER2_MODEL`,
  both defaulting to `deeprelay/deepseek-v4.1-flash`.
- **What a claim records.** The prompt version and hash (`SpecClaim.lineage`), whether the figure
  came from the AI, the heuristic or both (`SpecClaim.provenance`), and one model
  (`SpecClaim.model`, stamped by `readBy` in `src/shared/infra/ingest/pipeline-internal.ts`).
  **Before 2026-12-11 that model was wrong on escalated posts when the tiers used different
  models:** `combineExtractions` kept the tier 1 figures but wrote only tier 2's model into the
  metadata, so a tier 1 figure was stamped with tier 2's model. With both tiers on deepseek (the
  default) this changed nothing. Since step 0a, a claim read by two models also carries
  `SpecClaim.models`.
- **What a post records.** `RawDispatch.analysis` keeps the engine, the model, the prompt version,
  the escalation reasons and the evidence brake's drops and repairs (`droppedForEvidence`,
  `requoted`); `RawDispatch.outcome` keeps what the pipeline did with it (`auto-merged`,
  `auto-promoted`, `auto-discarded`, `queued`). A low-confidence extraction that named nothing is
  auto-discarded without a candidate row; only the dispatch's outcome records it.
- **Parsing.** Replies are read with `AIExtractionSchema` (`src/shared/contracts/extraction.schema.ts`),
  which is tolerant on purpose: it fills defaults for missing fields and drops broken list items,
  so even an empty object parses. Whether a reply followed the schema can only be seen in the raw
  reply.
- **Safety nets after the model.** The evidence brake (`applyEvidenceBrake`,
  `src/shared/infra/ingest/evidence-brake.ts`) drops a spec whose quote is not in the post and gives
  an AI quote one repair call. The deterministic verifier (`verifyClaim`,
  `src/entities/drone/verification-claim.ts`) runs seven checks on every claim: evidence, unit,
  bounds, identity, target, value-in-quote and wording.
- **The current benchmark** (`scripts/benchmark-models.mjs`, results in
  [modelbenchmark.md](./modelbenchmark.md)) runs four hand-written cases (named systems, a variant,
  one Cyrillic post, one negative) once, against a five-entry catalogue, and grades only `matchId`
  and `systems[].matchId`. On 2026-11-06 it gave `glm-5.3-flash` 2/4 (24 s median) and
  `deepseek-v4.1-flash` 1/4 (6 s median).

### Two couplings the model choice must keep working

- **The identity jury needs two model families.** With no `JURY_READERS` set, the daily AI brake on
  identity decisions (`juryReaders`, `src/shared/infra/identity/jury.server.ts`) uses DeepRelay's
  tier 1 and tier 2 models as its two readers, and does not run when both are the same model
  family. With one model on both tiers - today's default - it does not run at all. Setting
  `JURY_READERS` to two families (for example `deeprelay:deeprelay/deepseek-v4.1-flash,deeprelay:deeprelay/glm-5.3-flash`)
  turns it on without changing extraction.
- **The second reader must be a different model from every extractor of the post.**
  `independentReader` (`src/entities/drone/entailment.ts`) skips a reader only if its model is one
  of the models that extracted the post's claims (`extractorModels`). Before step 0a that list
  held only the last model, so with different tier models the reader could be the tier 1 model that
  extracted the figure it was asked about - and since 2026-12-10 the reader's "supported" can
  confirm a claim. Claims written before step 0a under a mixed configuration still name one model.

## What the current benchmark cannot tell us

1. **Four cases are a smoke test, not a measurement.** One flipped case moves a model by 25 points,
   and the October notes measured one model at 4/4, 3/4 and 4/4 on three runs.
2. **It grades identity only.** Whether the figures are right - what the dossier shows - is never
   scored.
3. **It grades one model call alone.** Production decides from the heuristic whether to call tier 1
   and from the combined result whether to call tier 2, then merges and brakes; one call says
   little about that flow.
4. **It has one Cyrillic post and one negative**, no real Telegram post and no multi-system report.

## The plan

### Step 0a - Record every model that read a post (built 2026-12-11)

`combineExtractions` keeps the models of both sides (`ExtractionMetadata.models`), `readBy` stamps
the list on every claim when more than one model read the post (`SpecClaim.models`), and the second
reader and the verifier controls skip every model in it (`extractorModels`,
`src/entities/drone/entailment.ts`). Claims written before it keep their single `SpecClaim.model`.
Tests: `src/test/extraction-models.test.ts`.

### Step 0 - Measure today's configuration from what is already stored (no model calls)

A read-only report, `scripts/report-extraction-quality.ts` (a dry run, like
`scripts/report-claim-units.ts`), reads the catalogue and the dispatches and gives, per model,
prompt version, post language (`textLanguage`, `src/entities/drone/audit.ts`) and attribute family:

- the share of AI-made claims verified, uncertain and rejected, and **which of the seven checks
  failed** - the failure taxonomy every later step is aimed at (heuristic-only figures are counted
  apart, through `SpecClaim.provenance`);
- claims whose value has no figure (the qualitative phrases), and payload and sensor names that
  share a stem on one entry (the inflected duplicates);
- from the dispatches: the share escalated to tier 2 and why, evidence-brake drops and repairs per
  model, and the outcome mix (`RawDispatch.outcome`).

**Attribution.** A claim from a post that escalated, while the tiers used different models, cannot
be given to one model from stored data (step 0a); such claims are reported as their own group,
"mixed run", never added to either model. Claims written after step 0a carry the full list.

It needs the owner's database, so the owner runs it; it writes nothing. **Done when** it runs
against the real archive and names the three largest failure classes, with counts, and the
escalated share.

### Step 1 - A benchmark that runs the production flow

A new script, `scripts/benchmark-extraction.ts`, runs each configuration through `runTwoTier` itself

- heuristic, `needsFastAI`, tier 1, `combineExtractions`, `needsDeepAI`, tier 2, the evidence brake
- against in-memory copies of the catalogue and candidate repositories, so nothing is written (the
  pipeline tests already run it this way). The transport is wrapped to record every call: which tier,
  which model, the raw reply, input and output tokens, latency, and repair calls.

**What is scored, per configuration, on the same posts:**

| Score                | How                                                                                                                                                                                       |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Verified claims**  | Each claim the flow produces is run through `verifyClaim` against its post. Reported as a **count** of verified claims and as a share - the count is what the decision rule reads (below) |
| **Identity**         | `matchId` against the catalogue on posts whose system is settled (a verified alias or a name match)                                                                                       |
| **Fabricated names** | A system name or alias in the answer that does not occur in the post (after the folding the evidence brake uses). Deterministic, and independent of what any earlier model said           |
| **Recall**           | Against the verified reference (`verifiedReference`), on the same posts. Reported, not decisive: the reference was built mostly by deepseek, so it favours deepseek                       |
| **Raw schema**       | Required keys and types checked on the **raw reply**, before `AIExtractionSchema`; reported apart from "usable after parsing"                                                             |
| **Failures**         | Empty answers, failed calls and timeouts stay in the count as failures; none is dropped from the denominator                                                                              |
| **Cost and latency** | The sum of the recorded tokens of every call the configuration actually made (tier 1, tier 2, repair calls), glm's tokens weighted 1.75; p50 and p95 per post                             |

**The samples, drawn once before the first comparison**, with a recorded seed
(`stratifiedSample`, `src/shared/infra/evaluation/sampling.ts`), stratified by language (English,
Ukrainian, Russian), platform, and single- or multi-system:

- **Development set**, about 150 posts. Steps 2 to 4 compare on it as often as they need.
- **Final set**, about 100 other posts, frozen and not opened until the last decision. The chosen
  configuration and prompt are scored on it once; the decision rule is read from that run.
- **Few-shot examples** for step 3 come from neither set.
- **Historical discards**, 20 dispatches whose outcome is `auto-discarded` and whose extraction named
  nothing, kept as their own group. They show what each configuration does with posts the old
  model gave up on; a name found there is listed, not counted against it, because the old model may
  simply have missed it. Fabricated names are what is penalised, on every post.

Posts behind audit items are left out of all sets, using the list of audited claim ids the second
reader already reads (`auditedClaimIdsExceptControls`), so nothing is scored on the audit seed set.
A 30-post subset of the development set runs three times per configuration to show the spread.

**Done when** today's configuration is scored on the development set, and its three reruns on the
subset agree within the spread they show.

The four-case script stays as a quick check that a model answers at all.

### Step 2 - The configurations to compare

| #   | Tier 1   | Tier 2   | Jury by default           |
| --- | -------- | -------- | ------------------------- |
| A   | deepseek | deepseek | Does not run (one family) |
| B   | deepseek | glm      | Runs (deepseek and glm)   |
| C   | glm      | glm      | Does not run (one family) |
| D   | glm      | deepseek | Runs                      |

A is today's default when neither `DEEPRELAY_TIER*_MODEL` is set. B spends the dearer model only
where the gate already judges the post hard. Its cost is not known in advance: tier 2 reads a longer
input, its answers may run longer, and the heuristic settles some posts without any call, so the
cost of each configuration is the measured token sum from step 1, not a formula from the escalated
share.

**The rule for a change**, fixed before the first run and read on the final set:

- **No fewer verified claims** on the same posts than today's configuration, and a higher verified
  share. A configuration that wins on share by saying less does not pass.
- No lower identity score, and no more fabricated names.
- Raw schema validity of at least 98 %, counting failed and empty calls as invalid.
- A p95 latency well inside the 90 s provider timeout (`PROVIDER_TIMEOUT_MS`).
- Between two that pass, the cheaper by measured tokens wins, unless the dearer one is clearly better
  on the multi-system and Cyrillic strata.

### Step 3 - Prompt changes, aimed by step 0

The two models are fixed, so the prompt is the larger lever. Only the changes the failure taxonomy
shows are worth making, each compared with the unchanged prompt on the development set, with the
configuration step 2 chose:

- **A schema the model is held to.** The proxy sends `response_format: { type: "json_object" }`
  (`src/shared/infra/ai-proxy.server.ts`). If DeepRelay accepts `json_schema` for these models (not
  yet checked: one test call settles it), sending the extraction schema should cut raw-schema
  failures; step 1's raw check measures it.
- **Bounds, in a form the normalizer reads.** Tell the model to write a bound as "no more than 1 m"
  or "up to 1 m", with its quote, and to leave a value with no figure out of `specs`. Checked on
  2026-12-11: `normalizeQuantityLoose` (`src/entities/normalization/units.ts`) reads "up to 1 m",
  "no more than 1 m", "не больше 1 м", "не более 1 м" and "до 1 м" as an upper bound, but not
  "≤ 1 m", "<= 1 m" or "at most 1 m", and not "не больше метра" (no figure). If the prompt is to
  allow the symbols or the number words, the normalizer gets them first, with a regression test.
- **One name per payload and sensor.** Ask for a canonical English name next to the verbatim quote,
  so "боевая часть" and "боевой части" arrive as one warhead. A deterministic merge on the stem
  stays as the backstop.
- **Examples from verified claims.** Two or three few-shot examples drawn from claims the verifier
  passed, outside both benchmark sets and never from audit items, chosen for the failure classes
  step 0 found. The prompt grows, so its tokens count in the cost.

Each change bumps the prompt version (now `drone-osint-v10`) and its hash; lineage records it, and the
Autonomy page's verified share per prompt version compares the two prompts on live data after the
switch.

### Step 4 - Translation for Cyrillic posts, as a benchmarked variant

The October notes (`modelbenchmark.md` §4, on NVIDIA models) found that translating Russian posts
first with `riva-translate-4b-instruct-v2` (about 1 s) narrowed the extraction time from 8-57 s to
6-15 s and removed one false match, but kept only four key terms in five. That was measured on other
models, so it is a hypothesis for these two. Compare it on the Cyrillic stratum of the development
set: the original post with its translation alongside, so proper nouns still come from the
original. It needs the NVIDIA key (translation only).

### Step 5 - Switch, and watch it on live data

- **The switch** is configuration: `DEEPRELAY_TIER1_MODEL`, `DEEPRELAY_TIER2_MODEL`, and the prompt
  file. Rolling back is the same edit back.
- **For A or C,** set `JURY_READERS` to two families. B and D rely on step 0a, which is built.
- **Watch** for a week after the switch: the verified share per prompt version on the Autonomy page,
  and the step 0 report rerun for the per-model split (the page shows prompt versions, not models).
  A drop below the step 0 baseline is the signal to roll back.

## Later, only if neither model clears the bar

Other providers' models, probed with `scripts/probe-availability.mjs` first, since listed models are
often not callable on a given key. As of 2026-12-11 the candidates worth a probe were NVIDIA's
`nemotron-3-super-120b-a12b` (it answered 404 in November), `mistral-small-4-119b-2603` and
`qwen3.5-122b-a10b`; Mistral's Small 4 and Large 4; Groq's `openai/gpt-oss-120b`, on a paid tier
only (the free plan's per-minute cap rejects this prompt); and on OpenRouter one pinned model, never
`openrouter/free`, which routes to whichever free model is up.

## What this plan does not do

- Fine-tune or self-host a model.
- Let a learner change the prompt on its own: prompt proposals are Phase 5 of the autonomy plan and
  need a `prompt` applier first.
- Read the audit seed set, or score any configuration on posts behind audit items.

## Order and size

| #   | Step                                        | Size | Needs from the owner                          |
| --- | ------------------------------------------- | ---- | --------------------------------------------- |
| 0a  | Record every model that read a post (built) | S    | Nothing                                       |
| 0   | Quality report on stored claims             | S    | Run it against the database, share the output |
| 1   | Production-flow benchmark and frozen sets   | M    | Run it with the DeepRelay key                 |
| 2   | Compare configurations A-D                  | S    | Nothing beyond step 1                         |
| 3   | Prompt v9 changes, each compared            | M    | Nothing                                       |
| 4   | Translation variant                         | S    | The NVIDIA key                                |
| 5   | Final-set run, switch and watch             | S    | The decision                                  |

Steps 0 and 1 can be written in parallel; step 3 waits for step 0's
taxonomy.
