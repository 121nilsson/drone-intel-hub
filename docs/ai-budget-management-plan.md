# AI budgets, model costs and response times

**Draft 5 · 2026-12-16 · baseline `1fa31f6`.** Three pull requests. Plan only. No implementation or production changes yet. The owner confirmed that cost and latency, including size-band weighting, stay together in PR 3. Once enabled, the system acts and recovers without waiting for a person.

| Change         | Operator question                                                     | What the system does with the answer                                         |
| -------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| PR 1 · Measure | How long does a comparable model attempt take? What did it consume?   | Supply actual attempt costs to PR 2 and comparable timing samples to PR 3.   |
| PR 2 · Limit   | How much input and output remain today and this week?                 | Skip exhausted accounts, defer work when necessary and resume automatically. |
| PR 3 · Choose  | Which eligible model verifies as often at lower cost or in less time? | Reuse the existing reversible extraction route.                              |

**Scope.** Support fixed UTC days, a configurable UTC week, separate input and output allowances, model factors and free endpoints. The owner's DeepRelay plan includes 125M weighted input and 12.5M weighted output per week. Confirm the reset weekday and time before configuring that account. The examples below use Monday 00:00 UTC. Local totals cover proxy traffic only. Direct scripts such as `scripts/benchmark-models.mjs` and other clients can spend the same quota.

Keep provider account APIs deferred. Leave rolling windows, monthly billing, currency ceilings, local-time reset calendars, distributed RPM coordination and long-term timing archives out of these PRs. Keep existing USD reporting through `aiPrices()` in `src/shared/infra/config.server.ts`.

## PR 1 · Measure once at the proxy

In `src/shared/infra/ai-proxy.server.ts`, instrument the send inside `callSingleProvider` after credential resolution. Today the proxy returns the requested model, drops the tier from accounting and reads only token totals. RPM and cooldowns are process-local. Keep pacing unchanged and label it accordingly.

- Add one narrow, indexed row per physical attempt beside `ai_usage_by_purpose` for 30 days. Record a unique attempt ID, UTC send time, provider, sent model, optional `reply.model`, tier when applicable, purpose, first/retry/fallback, estimated input size band, outcome, `durationMs`, raw and weighted input/output, effective factors and whether each defaulted. Keep caller-funded traffic separate. Never store content, keys or raw errors.
- Resolve the tariff **from the provider and sent `d.model`** inside `callSingleProvider` after routing, including every retry, fallback, verifier, challenger and jury call. Use `reply.model` only to flag a possible substitution. A reply naming `glm-5.4` for `deeprelay/glm-5.4` retains the configured 12× charge. Never reprice historical attempts.
- Use `performance.now()` from HTTP send through complete body read, excluding pacing and backoff. Preserve missing usage as unknown. Record failed sends and unusable replies. A skipped candidate has no attempt. Keep the existing completed-reply projection through `src/shared/infra/ai-usage.server.ts`. Never sum legacy totals and attempt facts. Deduplicate writes by attempt ID.
- Implement the factor map, free-account classification and Settings inventory in PR 1. PR 2 adds enforcement. Defer post-run spans, invocation origin, cached and reasoning breakdowns and exhaustion forecasts. Keep provider payloads and selection unchanged throughout PR 1.

**Operations** — Extend `src/features/autonomy/cost-panel.tsx` with today, current week and last 30 days. Filter by provider, sent model, purpose, tier and input size. Show sent attempts, usable replies, timeouts, raw and weighted input/output, unknown usage and sample counts. Include free endpoints. In PR 2 add remaining input/output and reset time. Show **verification spend separately** with distinct `entailment`, `challenge` and `jury` rows and their shares of each quota. A 12× verifier may consume more output than both extraction tiers combined. PR 3 excludes those costs.

```text
Same purpose, tier and input size band · first attempts
Model    Success/sent    Mean    P50    P95     Weighted in/out
A        98/100          120s    112s   181s    175k / 17.5k
B        99/100           30s     28s    47s    Free
```

**Acceptance.** Compute nearest-rank duration percentiles from successful attempts. A 20 s timeout followed by a 30 s fallback gives two rows and one successful 30 s sample. Test every reader role, missing factors, mismatched model names, missing usage, free calls, factor changes and identical outbound payloads. Reconcile the legacy completed-reply subset.

## PR 2 · Apply a local budget before each send

### Proposed settings

Document these in both environment examples. A provider maps to an account. Providers sharing an account share the weekly balance. Provider daily caps below are optional raw limits, including on free endpoints. Account allowances use weighted units.

```dotenv
DEEPRELAY_BUDGET_ACCOUNT=relay
AI_BUDGET_RELAY_WEEKLY_INPUT_TOKENS=125000000
AI_BUDGET_RELAY_WEEKLY_OUTPUT_TOKENS=12500000
AI_BUDGET_RELAY_RESET_UTC=MON@00:00
AI_BUDGET_RELAY_RESERVE_PERCENT=5
DEEPRELAY_TIER1_MODEL=deeprelay/deepseek-v4.1-flash
DEEPRELAY_TIER2_MODEL=deeprelay/glm-5.3-flash
VERIFIER_DEEPRELAY_MODEL=deeprelay/glm-5.4
DEEPRELAY_MODEL_MULTIPLIERS='{"deeprelay/deepseek-v4.1-flash":1,"deeprelay/glm-5.3-flash":1.75,"deeprelay/glm-5.3":12,"deeprelay/glm-5.4":12}'
# DEEPRELAY_DAILY_INPUT_TOKENS=20000000
# DEEPRELAY_DAILY_OUTPUT_TOKENS=2000000
NVIDIA_BUDGET_ACCOUNT=free_endpoints
AI_BUDGET_FREE_ENDPOINTS_TYPE=free
NVIDIA_RPM=35
```

| Owner's tariff                | Factor | Weighted input / output for 100,000 / 10,000 raw |
| ----------------------------- | -----: | -----------------------------------------------: |
| DeepSeek 4.1 Flash            |     1× |                                 100,000 / 10,000 |
| GLM 5.3 Flash                 |  1.75× |                                 175,000 / 17,500 |
| GLM 5.3 or GLM 5.4, non-Flash |    12× |                              1,200,000 / 120,000 |
| Free NVIDIA endpoint          |     0× |                                            0 / 0 |

Use exact decimals. A scalar applies to both directions. Allow separate `input` and `output` factors. A free account uses zero. On a mixed account configure free models explicitly at zero. **An omitted factor defaults to 1×** for accounting and ordinary configured calls, without an alert. PR 3 checks the factor source for automatic selection. Show every effective model for each budgeted provider in Settings, including both tiers, translation, vision, `VERIFIER_*_MODEL`, `CHALLENGER_READERS` and `JURY_READERS`, including derived choices. Group roles by provider and sent model ID. Show `1× (default)`, `12× (configured)` or `0× (free account)` beside each role. Missing premium mappings can understate actual consumption.

Keep legacy enforcement behaviour for deployments without configured budgets. Validate expected prefixes, units, reset and account references in one server parser. An invalid configured account blocks only its own routes and raises a diagnostic. Never assume a missing price means free. A zero cap blocks positive use. An absent cap imposes no extra restriction.

### Daily allocation and first start

1. Use the database instant and UTC boundaries. Align days to the weekly reset time. Keep `ai_token_usage` on its existing session-date convention during migration. It cannot reconstruct arbitrary reset boundaries.
2. At a known reset, start automatically with the configured quota. Apply the safety reserve once to the weekly limit. At each daily boundary freeze the remaining spendable amount divided by the remaining days including today, separately for input and output. Subtract today's debits once. Enforce every applicable cap independently.
3. On PR 2 startup, use PR 1 attempt history since the last reset to reconstruct the opening balances through today's boundary and subtract today's use once. Replay each attempt ID once. Only the first incomplete week needs an estimate. With missing pre-start history, cap the opening allocation at the smaller of the known remaining balance at today's boundary and the fraction of the spendable week represented by days left including today. Three days left means at most 3/7. Persist once and label it **estimated** until reset. Do not prorate by hour. Flag any later recording gaps separately.
4. Allow an optional server-side correction of remaining input/output with account, period, effective instant, reason and unique ID. Apply the difference once and undo with a linked inverse. No manual action is required for startup or reset.

With three days left after applying the reserve, 75M and 6M yield 25M and 2M today. After 5M and 0.4M the daily balance is 20M and 1.6M. A separate raw output cap of 1.8M with 0.4M raw used leaves 1.4M raw. Check each amount in its own units.

### One conditional debit, then reconcile

Use the attempt row from PR 1 and one balance table keyed by scope and UTC period. Keep the optional correction history in the existing ledger with a unique correction ID. No separate reservation service, lease sweeper or billing engine.

- After pacing, in one short transaction, create or lock applicable rows in stable order, recheck both directions and conditionally debit estimated input and reserved output against every applicable balance. Insert the unique attempt ID in the same transaction. Use the same attempt row for admission and observation. Only the worker that created the debit may send. A plain read followed by an unconditional upsert lets two workers spend the same remainder.
- Settle each attempt once by applying actual minus provisional amounts to the original dispatch period. Persist the outcome for replay. A timeout, crash or missing usage leaves the provisional amount visible as estimated until corrected or reset. Record late costs against their original period. Flag cross-reset uncertainty. Never retry a send to repair accounting.
- **Output reserve.** Count measured raw output samples for the same provider, sent model, purpose and tier over the prior 30 days. Include metered unusable replies and exclude missing output counts. With fewer than 20 samples, reserve 2,500 raw tokens. With at least 20 samples, use the nearest-rank P95 of those raw counts. Multiply once by the effective output factor for the account debit. Raw provider caps use the unweighted estimate. Apply the input factor to estimated raw input independently.
- At 12× the initial output debit is 30,000 units. The weekly 12.5M buys about 1.04M raw output or 59.5 calls/day at 2,500 raw before the safety reserve. A measured P95 of 4,000 reserves 48,000 units. P95 and a 5% margin cannot guarantee a hard cap. Record overruns and charge measured usage even on unusable replies.
- The original budget rollout left request payloads unchanged. The proxy now applies separate generation limits per purpose in `src/shared/infra/ai-output.server.ts`. Provider overrides in `.env.example` can lower the limit or disable it with zero. These limits can include reasoning tokens. A reply marked `length` is charged as unusable. When the cut came at the proxy's own limit, the same provider is asked once more without a limit, so the limit never fails a call that worked before it existed; a cut without one falls through to the next provider. A 400 or 422 that blames the limit (over the model's maximum, or over its context together with the prompt) is also sent once more without it, and that model is sent no limit for the rest of the process. A caller-supplied endpoint different from the configured endpoint receives no limit.
- On a storage failure defer capped routes. Try the next eligible candidate, including free NVIDIA when configured and allowed. Preserve pinned models, independent readers and existing provider exclusions. Temporary budget fallback never changes a stored model preference.
- If no route fits, retain the work and retry automatically at the next applicable release. Distinguish budget deferral, storage failure, configuration errors and provider outage. Track exhaustion per **account and direction** across all workers, even when a fallback succeeds. Atomically emit `ai_budget_deferred` in `autonomy_events` once on transition to zero usable daily or weekly capacity, then `ai_budget_resumed` once when capacity returns through reset, reconciliation or correction. Persist the transition with the balance and include the limiting period, before and after. Check replenishment during scheduled budget reads even without new sends. One oversized request with positive headroom is a local skip. No events per item, model, poll or retry. Reuse `ops:notify` for alerts and resolution.

**Autonomy** — Show the shared workload ceiling, provider availability, limiting direction and next reset. Preserve existing job limits. Free traffic still counts against applicable raw workload limits. The verification defaults are **8M input and 800k output**. Display effective overrides. Keep catalogue reading counts separate from today's usage.

| Proxy label                                                         | Existing daily workload counter        |
| ------------------------------------------------------------------- | -------------------------------------- |
| `entailment`, `challenge`                                           | `verifier`, `challenger`               |
| `identity`, `spec_key`                                              | Both use `identity`                    |
| `controls`, `jury`, `relevance`                                     | Same names, shared verification budget |
| `image_read`, `image_controls`, `image_review`                      | Same names, shared image budget        |
| `probe`, scheduled `dossier_brief`                                  | Separate probe and brief budgets       |
| Interactive `dossier_brief`, `briefing`, extraction and translation | No scheduled brief debit               |

**Acceptance.** Race two workers for the last unit. Exactly one sends. Test independent output exhaustion, two providers sharing a quota, free fallback, no eligible route, automatic reset and resumption, duplicate settlement, optional correction and reversal, and midweek starts with complete and incomplete history. At 12×, 19 samples reserve 30,000 units. With 20 samples and a 19th smallest value of 4,000, reserve 48,000 units. Verify that unrelated samples cannot cross the threshold. Test uncapped request bodies and one event pair per direction across concurrent workers and repeated polls.

## PR 3 · Use cost and latency in the existing model choice

Reuse `MODEL_ROUTE`, `src/entities/drone/model-yield.ts`, `src/shared/infra/autonomy/model-route-loop.server.ts` and the existing proposal applier. No second routing loop. Only extraction tiers participate.

1. Preserve the 30-day window, at least 200 verdicts per side and the existing quality floor. The candidate's lower 95% Wilson bound must be within one percentage point of the incumbent's observed verified rate or higher. Carry the tier and producing provider/model from PR 1 into new claim records. Label legacy inference and exclude ambiguous attribution from new comparisons.
2. **Automatic selection on quota accounts requires explicit factors.** Check the provider and sent model ID before exploration, proposal, application and stored-route reuse. An explicit scalar covers both directions. With separate factors, both must be configured. A defaulted incumbent can be replaced. Preserve configured order, ordinary fallbacks and pinned calls. Apply no model-name exclusions or multiplier ceiling. A configured 12× candidate can win on cost per verified claim under the same quality and savings rules. Free accounts retain their existing eligibility.
3. **Cost per verified claim** for each quota candidate is `max(weightedInput / weeklyInputQuota, weightedOutput / weeklyOutputQuota) / verifiedClaims`. Aggregate over the same 30 days for that candidate and extraction tier before taking the maximum. Use the full configured weekly denominators, and include spend on failed attempts with reported usage in the numerators. Display both shares and the binding direction. For DeepRelay, 1M input and 200k output consume 0.8% and 1.6% respectively. At 100 verified claims the cost is 0.016% of a week per claim. Free is explicit zero. Missing usage or zero verified claims cannot win. Preserve existing USD or raw comparisons for pairs outside quota accounting. Never compare unlike units.
4. Keep the 15% savings criterion and the clearly better quality alternative within 5% cost. Treat two free candidates as equal without dividing by zero. At comparable cost (within 5%, or both free), prefer a candidate with at least 20% lower median latency, no worse P95 and no higher timeout rate. Require 100 successful comparable first attempts per side in the same tier.
5. **Same traffic mix.** Use fixed estimated input bands of up to 1k, over 1k through 5k, over 5k through 15k, and over 15k estimated raw tokens. Weight each band by the incumbent's share of first attempts. Apply those same weights to each model's within-band latency distributions and timeout rates. Read P50 and P95 from the combined weighted distributions. Never average percentiles. Use a common pre-send input size estimate for band assignment so timeouts stay in the denominator. Store the band on PR 1 attempts. Missing coverage of an incumbent band or conflicting results give no latency decision.
6. Save the comparison and prior order with `model_route_applied`. Preserve the existing daily change limit, exploration share and withdrawal rules, including the seven-day rest after withdrawal. Recheck a latency-based choice on fresh comparable samples and withdraw via `model_route_unapplied` if its advantage disappears or reliability degrades. With `MODEL_ROUTE=off`, keep configured order and enforce account limits independently.

**Settings** — Separate effective account and tariff configuration from extraction results. Show configured first, sent model, any reported ID mismatch, verified count and interval, raw and weighted units per verified claim, P50/P95, sample coverage and the decision or reason for holding.

**Acceptance.** For equal cost and sufficient quality, a 30 s candidate can replace a 120 s incumbent. Reject a faster candidate with weak quality, poor tail latency or too few samples. Test output-bound ranking, unequal traffic mixes, both-free, missing usage, stale routes, switch off, withdrawal and unchanged reader calls. On a quota account, verify that an explicit 1× can be explored and promoted, while a defaulted 1× can be routed away from but cannot be explored or promoted. Removing a factor invalidates automatic preference for that pair. An explicitly configured 12× candidate that meets the quality floor and saves 15% per verified claim can win. Test the same model ID on two providers with different factor sources.

## Implementation boundaries and release checks

- Keep period, weighting and comparison rules pure in entities. Expose narrow recording, debit and report contracts. Inject time and storage via server services. Keep SQL in adapters under `src/shared/infra/postgres` and use additive idempotent migrations. UI components consume computed reports.
- Update `docs/architecture.md`, `docs/threat-model.md` and environment examples with the affected PR. Apply the autonomy-change skill for decisions and events. Register each event with its writer. Use synthetic clocks, mock transports and a disposable database. Run the baseline and final green checks per PR.
- Roll back routing via its existing withdrawal and switch. Preserve debit history when reverting enforcement and pause affected paid traffic until equivalent limits are restored. The previous reports remain readable if timing collection stops.
