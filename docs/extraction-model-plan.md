# Extraction model plan

Status, 2026-12-11: plan, nothing built. Roadmap item "Find a better extraction model" (High).
Every statement about the code below was checked against `main` on 2026-12-11. Every step runs
without a person in its loop; the owner picks the configuration at the end, by editing
environment variables.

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
- **What a claim records.** Every claim an AI pass produced carries the model that actually served
  it (`SpecClaim.model`, stamped by `readBy` in `src/shared/infra/ingest/pipeline-internal.ts`)
  and the prompt version and hash (`SpecClaim.lineage`). In a combined heuristic and AI extraction,
  `SpecClaim.provenance` says whether the figure came from the AI, the heuristic, or both.
- **What a post records.** `RawDispatch.analysis` keeps the engine, the model, the prompt version,
  the escalation reasons and the evidence brake's drops and repairs (`droppedForEvidence`,
  `requoted`); `RawDispatch.outcome` keeps what the pipeline did with it (`auto-merged`,
  `auto-promoted`, `auto-discarded`, `queued`). A low-confidence extraction that named nothing is
  auto-discarded without a candidate row; only the dispatch's outcome records it.
- **Routing.** Heuristic first (`heuristicFirst`), then the AI. Providers are always tried in
  priority order, and DeepRelay has the highest priority, so with its key set it answers first.
  The tier routes in `src/shared/infra/ai-providers.ts` (`AI_TIER1_PRIMARY` and friends) are not
  consulted for ordering. Each tier's model on DeepRelay is `DEEPRELAY_TIER1_MODEL` and
  `DEEPRELAY_TIER2_MODEL`, both defaulting to `deeprelay/deepseek-v4.1-flash`.
- **Escalation to tier 2** (`needsDeepAI`, `src/entities/drone/extraction-gates.ts`) happens on low
  combined confidence, on a multi-system post whose figures were not attributed to each system,
  and on conflicting identity (a system matched to the catalogue and also named a variant). It is a
  second call after tier 1, so an escalated post is paid for twice.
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

- **The identity jury needs both DeepRelay models.** With no `JURY_READERS` set, the daily AI brake
  on identity decisions (`juryReaders`, `src/shared/infra/identity/jury.server.ts`) uses DeepRelay's
  tier 1 and tier 2 models as its two readers, and does not run when both are the same model
  family. With one model on both tiers - today's default - it does not run at all. A configuration
  that puts one model on both tiers must set `JURY_READERS` to two families explicitly.
- **The second reader must be a different model from the extractor.** `independentReader`
  (`src/entities/drone/entailment.ts`) skips any reader whose model extracted a claim of the post.
  Readers are tried in `VERIFIER_PROVIDERS` order (default `groq,mistral,nvidia,deeprelay,openrouter`),
  and DeepRelay reads with its tier 2 model unless `VERIFIER_DEEPRELAY_MODEL` is set. If DeepRelay
  is the only provider with a key, a post that both DeepRelay models read (tier 1, then escalated
  to tier 2 on the other model) has no independent reader. Keeping one free provider key (Groq or
  Mistral) for the reader avoids that.

## What the current benchmark cannot tell us

1. **Four cases are a smoke test, not a measurement.** One flipped case moves a model by 25 points,
   and the October notes measured one model at 4/4, 3/4 and 4/4 on three runs.
2. **It grades identity only.** Whether the figures are right - what the dossier shows - is never
   scored.
3. **It grades the model alone.** Production wraps the model in the heuristic, the evidence brake and
   the verifier, so a model that loses the strict grading can still be the better choice in the
   pipeline, and the reverse.
4. **It has one Cyrillic post and one negative**, no real Telegram post and no multi-system report.

## The plan

### Step 0 - Measure today's configuration from what is already stored (no model calls)

A read-only report, `scripts/report-extraction-quality.ts` (a dry run, like
`scripts/report-claim-units.ts`), reads the catalogue and the dispatches and gives, per model
(`SpecClaim.model`), prompt version, post language (`textLanguage`, `src/entities/drone/audit.ts`)
and attribute family:

- the share of AI-made claims verified, uncertain and rejected, and **which of the seven checks
  failed** - the failure taxonomy every later step is aimed at (heuristic-only figures are counted
  apart, through `SpecClaim.provenance`);
- claims whose value has no figure (the qualitative phrases), and payload and sensor names that
  share a stem on one entry (the inflected duplicates);
- from the dispatches: the share escalated to tier 2 and why, evidence-brake drops and repairs per
  model, and the outcome mix (`RawDispatch.outcome`).

The escalated share is also what prices a mixed configuration (step 2). The report extends what
`verificationByPromptVersion` (`src/entities/drone/verification-coverage.ts`) already does, with
the model as a second axis. It needs the owner's database, so the owner runs it; it writes nothing.

**Done when** it runs against the real archive and names the three largest failure classes, with
counts, and the escalated share.

### Step 1 - A benchmark on real posts

A new script, `scripts/benchmark-extraction.ts`, runs the **production** extractor
(`OpenAICompatibleExtractor`, `src/shared/infra/openai-compatible-ai.ts`: same prompt, same
normalization) and then `applyEvidenceBrake` over a frozen sample of stored posts, once per
configuration, and scores what comes out:

| Score                | How                                                                                                                           | Why                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **Verified share**   | Each claim produced is run through `verifyClaim` against its post                                                             | Needs no reference, so it does not favour the model that built today's catalogue |
| **Identity**         | `matchId` against the catalogue on posts whose system is settled (a verified alias or name match); negatives must give `null` | Wrong identity files claims under the wrong system, the most expensive error     |
| **Recall**           | Against the verified reference (`verifiedReference`) through `evaluateHeuristic`, which takes any `IntelExtractor`            | Secondary: the reference was built mostly by deepseek, so it favours deepseek    |
| **Shape**            | Valid JSON with the required keys; values with no figure filed as specs; inflected duplicates                                 | The failure modes the review and the October notes found                         |
| **Latency and cost** | p50 and p95 per post; input and output tokens, with glm's tokens weighted 1.75                                                | Escalation and reasoning output are where the cost hides                         |

**The sample.** About 150 posts that produced candidates, drawn once with a recorded seed
(`stratifiedSample`, `src/shared/infra/evaluation/sampling.ts`), stratified by language (English,
Ukrainian, Russian), platform, and single- or multi-system, plus 20 negatives: dispatches whose
outcome is `auto-discarded` and whose extraction named nothing. Frozen as a fixture, so every
configuration reads the same posts. Posts behind audit items are left out, using the same list of
audited claim ids the second reader already reads (`auditedClaimIdsExceptControls`), so nothing is
scored on the audit seed set. A 30-post subset runs three times per configuration to show the
spread.

**Done when** today's configuration is scored on the sample, and its three reruns on the subset
agree within the spread they show.

The four-case script stays as a quick check that a model answers at all.

### Step 2 - The configurations to compare

| #   | Tier 1   | Tier 2   | Token cost, relative           | Jury by default           |
| --- | -------- | -------- | ------------------------------ | ------------------------- |
| A   | deepseek | deepseek | 1                              | Does not run (one family) |
| B   | deepseek | glm      | 1 + 0.75 × the escalated share | Runs (deepseek and glm)   |
| C   | glm      | glm      | 1.75                           | Does not run (one family) |
| D   | glm      | deepseek | about 1.75                     | Runs                      |

A is today's default when neither `DEEPRELAY_TIER*_MODEL` is set. B spends the expensive model only
where the gate already says the post is hard, which is the case the tiers exist for; its real cost
depends on the escalated share from step 0 (at 20 % escalated, about 1.15). D is listed for
completeness and is not expected to win.

**The rule for a change.** Over the full sample, a configuration replaces today's when it has a
higher verified share, no lower identity score, no lower score on negatives, schema validity of at
least 98 %, and a p95 latency well inside the 90 s provider timeout (`PROVIDER_TIMEOUT_MS`). Between
two that pass, the cheaper one wins unless the dearer one is clearly better on the multi-system and
Cyrillic strata.

### Step 3 - Prompt changes, aimed by step 0

The two models are fixed, so the prompt is the larger lever. Only the changes the failure taxonomy
shows are worth making, each benchmarked against the unchanged prompt on the same sample with the
configuration step 2 chose:

- **A schema the model is held to.** The proxy sends `response_format: { type: "json_object" }`
  (`src/shared/infra/ai-proxy.server.ts`). If DeepRelay accepts `json_schema` for these models (not
  yet checked: one test call settles it), sending the extraction schema removes the missing-keys
  failures outright.
- **Bounds, not phrases.** Tell the model to report "no more than a metre" as a bound with its quote
  ("≤ 1 m") and to leave a value with no figure out of `specs`. Consensus already reads bounds
  (`parseRange` in `src/entities/drone/consensus.ts`).
- **One name per payload and sensor.** Ask for a canonical English name next to the verbatim quote,
  so "боевая часть" and "боевой части" arrive as one warhead. A deterministic merge on the stem
  stays as the backstop.
- **Examples from verified claims.** Two or three few-shot examples drawn from claims the verifier
  passed (never from audit items), chosen for the failure classes step 0 found. The prompt grows, so
  its token cost is part of the comparison.

Each change bumps the prompt version (`drone-osint-v9`) and its hash; lineage records it, and the
Autonomy page's verified share per prompt version compares the two prompts on live data after the
switch.

### Step 4 - Translation for Cyrillic posts, as a benchmarked variant

The October notes (`modelbenchmark.md` §4, on NVIDIA models) found that translating Russian posts
first with `riva-translate-4b-instruct-v2` (about 1 s) narrowed the extraction time from 8-57 s to
6-15 s and removed one false match, but kept only four key terms in five. That was measured on other
models, so it is a hypothesis for these two. Benchmark it as a variant on the Cyrillic stratum: the
original post with its translation alongside, so proper nouns still come from the original. It
needs the NVIDIA key (translation only). Adopt it only if the Cyrillic stratum improves on verified
share and identity.

### Step 5 - Switch, and watch it on live data

- **The switch** is configuration: `DEEPRELAY_TIER1_MODEL`, `DEEPRELAY_TIER2_MODEL`, and the prompt
  file. Rolling back is the same edit back.
- **Keep the couplings working:** for A or C, set `JURY_READERS` to two families; whichever is
  chosen, check the second reader still has an independent model for every post (above).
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

| #   | Step                                  | Size | Needs from the owner                          |
| --- | ------------------------------------- | ---- | --------------------------------------------- |
| 0   | Quality report on stored claims       | S    | Run it against the database, share the output |
| 1   | Real-post benchmark and frozen sample | M    | Run it with the DeepRelay key                 |
| 2   | Compare configurations A-D            | S    | Nothing beyond step 1                         |
| 3   | Prompt v9 changes, each benchmarked   | M    | Nothing                                       |
| 4   | Translation variant                   | S    | The NVIDIA key                                |
| 5   | Switch and watch                      | S    | The decision                                  |

Steps 0 and 1 can be written in parallel; step 3 waits for step 0's taxonomy.
