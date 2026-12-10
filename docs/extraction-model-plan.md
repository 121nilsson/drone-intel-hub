# Extraction model plan

Status, 2026-12-11: plan, nothing built. Roadmap item "Find a better extraction model" (High).
Owner of the decisions below: the project owner. Every step runs without a person in its loop; the
owner only picks the model at the end, by editing environment variables.

## Why

Most of the noise an outside review found in the dossiers starts at extraction: qualitative phrases
filed as figures ("не больше метра", "высокая"), the same warhead or sensor in three inflected
forms, variants filed under the family. Everything downstream - the evidence brake, the
verifier, consensus, the identity loops - cleans up after the extractor. A better extractor
lifts all of them at once.

## Where it stands

- **Prompt.** `drone-osint-v8` in `src/shared/contracts/extraction-prompt.json` (about 4,500
  characters), pinned with its hash by `src/test/prompt-guard.test.ts`. Every new claim records the
  prompt version and hash in `SpecClaim.lineage`, and the model in `SpecClaim.model`.
- **Routing.** Heuristic first (`heuristicFirst`), then tier 1 and tier 2 through
  `src/shared/infra/ai-providers.ts`, with escalation gates in
  `src/entities/drone/extraction-gates.ts`. DeepRelay answers first when its key is set
  (`deeprelay/deepseek-v4.1-flash` for both tiers); NVIDIA is skipped for extraction with
  `AI_SKIP_PROVIDERS=nvidia` since its recommended model stopped answering.
- **Safety nets after the model.** The evidence brake drops a spec whose quote is not in the post and
  gives an AI quote one repair call (`src/shared/infra/ingest/evidence-brake.ts`); the deterministic
  verifier checks evidence, unit, bounds and identity on every claim.
- **The benchmark** (`scripts/benchmark-models.mjs`, results in [modelbenchmark.md](./modelbenchmark.md))
  runs four hand-written cases once, against a five-entry catalogue, grading only `matchId` and
  `systems[].matchId`. On 2026-11-06 no configured model scored above 2/4.

## What the current benchmark cannot tell us

1. **Four cases are a smoke test, not a measurement.** One flipped case moves a model by 25 points,
   and the October notes measured the same model at 4/4, 3/4 and 4/4 on reruns.
2. **It grades identity only.** Whether the figures are right - the thing the dossier shows - is
   never scored.
3. **It grades the model alone.** Production wraps the model in the heuristic, the evidence brake and
   the verifier, so a model that fails the strict grading can still be the best choice in the
   pipeline, and the reverse.
4. **It has no Russian or Ukrainian Telegram post of the kind the archive is full of**, no
   multi-system report and only one negative.

## The plan

### Step 0 - Measure the incumbent from what is already stored (no model calls)

The archive already holds what the incumbent produced and what the verifier said about it. A
read-only report, `scripts/report-extraction-quality.ts` (dry run, like `report-claim-units.ts`),
groups machine-made claims by `SpecClaim.model`, prompt version, post language
(`textLanguage`) and attribute family, and gives for each group:

- the share verified, uncertain and rejected, and **which check failed** (evidence, unit, bounds,
  identity) - the failure taxonomy every later step is aimed at;
- claims whose value has no figure (the qualitative phrases), and payload and sensor names that
  share a lemma on one entry (the inflected duplicates);
- from the dispatches' `analysis`: evidence-brake drops and repairs per model, escalations to tier
  2, and the identity outcome (auto-merge, auto-promote, queue, discard).

This extends `verificationByPromptVersion` (`src/entities/drone/verification-coverage.ts`) with
the model as a second axis. It needs the owner's database, so the owner runs it; it writes nothing.

**Done when** the report runs against the real archive and names the three largest failure
classes, with counts.

### Step 1 - A benchmark on real posts

A new script, `scripts/benchmark-extraction.ts`, runs each candidate model through the
**production** extractor - same prompt, same normalization, same evidence brake - over a frozen
sample of stored posts, and scores what comes out:

| Score                | How                                                                                                                         | Why                                                                                 |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **Verified share**   | Each claim the model produces is run through the deterministic verifier (`verifyClaim`)                                     | Needs no reference, so it does not favour the model that produced today's catalogue |
| **Identity**         | `matchId` against the catalogue for posts whose system is settled (verified alias or name hit); negatives must give `null`  | Wrong identity files claims under the wrong system, the most expensive error        |
| **Recall**           | Against the verified reference (`verifiedReference`), through `evaluateHeuristic`, which already takes any `IntelExtractor` | Secondary: the reference was built mostly from the incumbent, so it favours it      |
| **Shape**            | Valid JSON with the required keys, qualitative values filed as figures, inflected duplicates                                | The failure modes the review and the October notes found                            |
| **Latency and cost** | p50 and p95 per post, input and output tokens                                                                               | A reasoning model's thinking can cost five times its answer                         |

**The sample.** About 150 posts drawn once with a recorded seed, stratified by language (English,
Ukrainian, Russian), platform, single- or multi-system, and 20 negatives (posts the pipeline
discarded as irrelevant). Frozen as a fixture so every model sees the same posts. It never includes
a post behind an audit item, so nothing that learns reads `verification_audit`. A 30-post subset
runs three times per model to show the spread.

**Done when** the incumbent's scores on the sample are recorded, and a rerun of the incumbent lands
within the spread the subset shows.

The four-case script stays as a quick smoke test of whether a model answers at all.

### Step 2 - Candidates

Availability changes monthly, so each is probed with `scripts/probe-availability.mjs` before it is
benchmarked; a model that is listed but does not answer is dropped. As of 2026-12-11:

| Provider   | Candidates                                                                                                                                 | Notes                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| DeepRelay  | `deepseek-v4.1-flash` (incumbent), `glm-5.3-flash`, any other model the plan includes                                                      | Flat-rate plan, so cost is credits, not tokens. `glm-5.3-flash` costs 1.75x the credits. The owner lists what the plan offers; it is not published |
| NVIDIA     | `nemotron-3-super-120b-a12b` (re-probe: it answered 404 on 2026-11-06), `mistral-small-4-119b-2603`, `qwen3.5-122b-a10b`, `gemma-4-31b-it` | Free tier; most listed models are not callable on a given key, so the probe decides                                                                |
| Mistral    | Mistral Small 4, Mistral Large 4 (public preview), Ministral 3 14B, GLM 5.3 on the Mistral API                                             | `ministral-14b-2512` failed on missing keys in November; structured outputs (step 3) may fix that                                                  |
| Groq       | `openai/gpt-oss-120b` (production), `qwen/qwen3.8-27b` (preview)                                                                           | The free plan's per-minute token cap rejects this prompt outright; only worth testing on a paid tier                                               |
| OpenRouter | One pinned model, never `openrouter/free`                                                                                                  | `openrouter/free` routes to whichever free model is up, so two runs do not test the same model                                                     |

**The rule for a change.** Over the full sample, the new model must have a higher verified share
than the incumbent, no lower identity score, no lower score on negatives, schema validity of at
least 98 %, and a p95 latency the sync can absorb (under the 90 s provider timeout, with room). Tier
1 and tier 2 are judged apart: tier 1 on all posts, tier 2 on the escalated ones (multi-system and
Cyrillic), where accuracy matters more than speed.

### Step 3 - Prompt and output changes, aimed by step 0

Only the changes the failure taxonomy shows are worth it, each benchmarked against the unchanged
prompt on the same sample:

- **Structured outputs.** Send the extraction schema as a JSON schema where the provider supports it
  (`response_format: json_schema`), instead of `json_object`. Removes the missing-keys failures
  outright on models that honour it.
- **Bounds, not phrases.** Tell the model to report "no more than a metre" as a bound with its quote
  ("≤ 1 m") and to leave a value with no figure out of `specs`. The consensus model already reads
  bounds (`parseRange`).
- **One name per payload and sensor.** Ask for a canonical English name next to the verbatim quote,
  so "боевая часть" and "боевой части" arrive as one warhead. A deterministic merge on the lemma
  stays as the backstop.
- **Examples from verified claims.** Two or three few-shot examples drawn from claims the verifier
  passed (never from the audit seed set), chosen for the failure classes step 0 found.

Each change bumps the prompt version (`drone-osint-v9`) and its hash, so lineage and
`verificationByPromptVersion` compare the two prompts on live data after the switch.

### Step 4 - Translation for Cyrillic posts, as a benchmarked variant

The October notes found that translating Russian posts first (`riva-translate-4b-instruct-v2`, about
1 s) cut latency variance from 8-57 s to 6-15 s and removed one false match, but lost about one key
term in five. Benchmark it as a variant in step 1: extract from the original with the translation
given alongside, so proper nouns come from the original text. Adopt it only if the Cyrillic stratum
improves on verified share and identity.

### Step 5 - Switch, and watch it on live data

- **The switch** is configuration: `DEEPRELAY_TIER1_MODEL` / `_TIER2_MODEL` (or another provider's),
  `AI_TIER1_PRIMARY`, and the prompt file. Rolling back is the same edit back.
- **The second reader must stay independent.** `independentReader` already refuses the model that
  extracted a post; if the new extractor is a model the reader order (`VERIFIER_PROVIDERS`) puts
  first, reorder it so the reader is a different model family.
- **Watch** the verified share per model and prompt version on the Autonomy page for a week after
  the switch, against the step 0 baseline. A drop below the baseline is the signal to roll back.

## What this plan does not do

- Fine-tune or self-host a model. Worth revisiting only if no hosted model clears step 2.
- Let a learner change the prompt on its own. Prompt proposals are Phase 5 of the autonomy plan and
  need a `prompt` applier first.
- Read the audit seed set, or score any model on posts behind audit items.

## Order and size

| #   | Step                                  | Size | Needs from the owner                          |
| --- | ------------------------------------- | ---- | --------------------------------------------- |
| 0   | Quality report on stored claims       | S    | Run it against the database, share the output |
| 1   | Real-post benchmark and frozen sample | M    | Run it with the provider keys                 |
| 2   | Probe and benchmark candidates        | S    | DeepRelay's model list; keys                  |
| 3   | Prompt v9 changes, each benchmarked   | M    | Nothing                                       |
| 4   | Translation variant                   | S    | Nothing                                       |
| 5   | Switch and watch                      | S    | The decision                                  |

Steps 0 and 1 can be written in parallel; step 3 waits for step 0's taxonomy.
