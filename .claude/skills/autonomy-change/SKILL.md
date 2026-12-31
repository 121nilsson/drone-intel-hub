---
name: autonomy-change
description: Checklist for changing the autonomy machinery in drone-intel-hub - adding a loop or scheduled job, an on/off switch, a ledger event kind, a Proposal kind or applier, or anything that lets the system change data without a person. Use before touching shared/infra/autonomy, shared/infra/proposals, shared/contracts/proposals.ts, scheduled tasks or the verification and rule-promotion loops.
---

# Changing the autonomy machinery

The direction and principles are in `AGENTS.md`. The point of every rule below is that a person can
still see what the system did and undo it.

## Adding a loop or scheduled job

1. Add it to `SCHEDULED_TASKS` (`src/shared/contracts/scheduled-tasks.ts`); `vite.config.ts` and the
   Evaluation page read that one list.
2. If it can change data on its own, give it a switch in `AUTONOMY_SWITCHES`
   (`shared/infra/autonomy/switches.server.ts`), read at call time with
   `autonomySwitchEnabled(name)`, or `switchOn(name)` for one with `button: true`, and put the name
   in the job's `switch` field. Never read `process.env` in the loop.
3. Run it through `recordTaskRun` so a failure and a skip are visible.
4. Test: switch off means no change, and the job names a defined switch.

## Writing to the ledger

- Every autonomous decision writes one `autonomy_events` row (`ledger.server.ts`), with before and
  after and a way back. Decisions are kept forever; only kinds in `HEARTBEAT_EVENT_KINDS` are pruned.
- Add the kind to `AUTONOMY_EVENT_KINDS` in the same change as the code that writes it, never before.
  A kind nothing writes makes the ledger look more complete than it is.

## Proposals

- A change request is a `Proposal`. A new kind needs an applier in `shared/infra/proposals`
  registered in `PROPOSAL_APPLIERS`, tests, and its ledger event kind, all in one change. A kind
  without an applier is refused by `admitProposal`.
- The applier's `check` assigns the risk tier from the kind and payload. The proposer's own risk is
  ignored. Aliases and stopwords are high risk: an alias files claims under the wrong system and
  removing it does not re-file them.
- `AUTO_APPLY_TIERS` is `["low"]` (opened by the owner, 2026-12-10). Medium and high open only
  when the owner edits that line. No tier waits on the human audit; `/audit` is an optional spot check.
- Payloads stay data in the literal-terms DSL, never regex or code.

## Who outranks whom

The analyst's verdict (`SpecClaim.review`) outranks every automated one. Nothing that learns may read
the audit seed set (`verification_audit`) or the frozen holdout, or make the verifier more lenient;
a loop may hold a verifier path as principle 7 in `AGENTS.md` says. A learner
is never scored on data it was fitted on. Identity changes (aliases, families, origin, merges) apply
unattended only with a switch, a deterministic evidence gate, a marker, a ledger event, a reversal
that re-files the claims and a per-run cap (aliases do: `shared/infra/identity/alias-promotion.server.ts`);
without a gate of their own they are proposed. A model's reading decides an identity question in two
places only, both opened by the owner: since 2026-12-11 the duplicate jury (`identity_duplicate_jury`,
`shared/infra/identity/duplicate-jury.server.ts`) and since 2026-12-25 what an entry is
(`identity_kind`, `shared/infra/identity/entry-kind.server.ts`). Two readers from different model
families, each with a vote earned on the controls, must agree and quote the reports. In the first,
"same" is a reason the merge gate accepts (always cautioned, no hard block lifted) and "different"
writes `Drone.distinctAuto`; in the second they set a scope or retire an entry without figures. All
of it has withdrawals. The AI brake itself only withdraws. Do not give a model a say anywhere else
without the owner opening it.

The Queue is worked by rules (`entities/drone/queue-standing.ts`, switch `queue_drain`). A new rule
there is a standing in `QUEUE_STANDINGS` with its sentence, so the Queue page and the loop cannot
disagree; a discard by age carries a reason in `Candidate.agedOut` and counts in the sync's
`queue_set_aside` event.

## What consensus reads

The deterministic verdict acts in consensus (`claimGrade`, `claimCounts`). The second reader's
"supported" confirms an uncertain claim only where its injected controls give it a vote
(`entities/drone/reader-vote.ts`), and never past a rule about the figure itself or one the vote is closed
for (`ABOUT_THE_FIGURE` and `VOTE_CLOSED` in `entities/drone/claim-review.ts`); its "contradicted" removes an uncertain claim from the count only
where its true controls give it an objection vote, and "not found" never does. A verified claim it
contradicts, quoting the post, is held as unconfirmed and stays counted, where its model family has
earned that on known answers (`entities/drone/reader-hold.ts`, `entities/drone/known-answers.ts`,
switch `reader_hold`). A confirmed headline figure that a reader finds to be one occasion's or a plan's is
held the same way, on a record earned on figures whose kind is known (`entities/drone/figure-kind.ts`, switch
`figure_kind`). A new reader of consensus
earns its say from machine evidence - controls, survival in the ledger, invariants - never from a
person's sample, and the UI says what it acts on.

The image reader is such a reader (`entities/media/reader-controls.ts`). A figure only an image carries
has the verifier's `image_text` check and is `unconfirmed`; the image reader's vote
(`entities/drone/image-vote.ts`, switch `image_reader_vote`) confirms it where drawn control cards
have earned it for that script, provider and model (`entities/media/reader-controls.ts`), and only
for text that reader itself read. The second reader never confirms such a claim. What a model says
an image shows (`MediaAsset.reading`) is not evidence: no gate, consensus rule or identity loop may
read it, and `src/test/image-observations-not-evidence.test.ts` fails when one does. Text read in
an image stays in `RawDispatch.imageText`; only the readers that should see both call `postText`.
