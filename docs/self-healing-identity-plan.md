# Self-healing identity: merge, split, origin and family without a person

Status, 2026-12-10: all nine steps of §12 are built (steps 1 to 6 on 2026-12-07, 7 to 9 on 2026-12-08 and 12-09). The "Where it stood" table below records the state before this plan, not now. It extends the alias,
relation and spec-key loops to the operations that change the shape of the catalogue. The owner's
instruction: no person is part of any loop, and the system should be lean and act. An analyst may
override a decision, and that override always wins, but nothing waits for one.

## Why this plan is short on gates

Earlier work built evidence and approval in front of every action, so little healed. This plan
turns that around. A loop acts at a small cap on its strongest deterministic reason. The action
stores its exact inverse before it writes. Checks run after the act, and an action that fails them
is reverted. Exact undo is what earns a loop the right to act. Nothing has to be proven before the
first action.

## Where it stood (before this plan)

| Operation        | Today                                                                                                                   | Why it cannot act alone                                                                                                         |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Alias            | Applied automatically, rechecked, withdrawn, and posts re-filed (`src/shared/infra/identity/alias-promotion.server.ts`) | A revoked alias is never applied again; trust needs analyst reviews                                                             |
| Variant relation | Applied automatically (`src/shared/infra/identity/relation-promotion.server.ts`)                                        | Same                                                                                                                            |
| Spec key         | Applied automatically; trust comes from the loop's own ledger (`src/entities/drone/spec-key-healing.ts`)                | Nothing: this is the pattern to copy                                                                                            |
| Merge            | UI button; donor hard-deleted (`src/shared/infra/catalog/merge.ts`)                                                     | No undo. The pair merge drops `originClaims`, `originReview`, `identityReview`, `organizationLinks` and the donor's Wikidata id |
| Split            | UI button (`src/shared/infra/catalog/split.ts`)                                                                         | Undo is per moved claim only; the new entry stays                                                                               |
| Origin           | Unknown origin filled silently by `src/entities/drone/repair.ts`; changes are proposals                                 | Fill leaves no marker and no ledger event                                                                                       |
| Family class     | Analyst only; `src/entities/drone/family-audit.ts` proposes                                                             | No marker, no undo                                                                                                              |
| Candidates       | One AI read per run (`src/shared/infra/identity/system-review.server.ts`); `same_as` proposals stored, never read       | Coverage is limited by the model budget                                                                                         |

## The lean contract

Every self-healing loop follows these steps, in order:

1. **Act** at cap 1 when there is a strong deterministic reason and no hard block.
2. **Store the exact inverse before the write.** This is a journal row, or a redirect field that
   undoes by clearing it.
3. **Check after.** The loop's daily recheck re-runs its own gate. Catalogue invariants run
   nightly. Each failure is blamed on the autonomous decision whose marker on the data made it
   possible (§9), not on the most recent action.
4. **Brake.** A failed check withdraws the action. When a category's reversal rate is too high, the
   breaker first stops that category from applying, then reverts its suspect actions, newest first.
5. **Grow the cap from survival.** The cap is computed from `autonomy_events` when it is read; there
   is no trust table. Only actions that survived at least one recheck count.
   - `cap = clamp(1 + floor(surviving / 10), 1, 10)`.
   - The cap drops to 1 when more than 30 % of the last 20 decisions were reversed. No rate is
     read from fewer than 5 applied events, so one early reversal cannot pause a new loop.
   - Built in `src/shared/infra/autonomy/loop-cap.ts` (`loopCap`, pure) and
     `loop-cap.server.ts` (`readLoopCap`, which reads the loop's applied and withdrawal kinds from
     the ledger and logs the cap each run). The alias, relation, spec-key healer and spec-key
     review loops use it; the older distrust stop stays beside it.
   - The loop pauses, withdrawing only, when more than 50 % were reversed.
   - A paused loop restarts at cap 1 after 7 days, like rule probation. A loop that never restarts
     is a dead loop.
6. **Analyst verdicts override, and can pin a target.** No step needs one. When verdicts exist,
   they count in the reversal rate.

The switch for each loop is defined once in `src/shared/infra/autonomy/switches.server.ts` and
defaults to on. It gives visibility and an off switch; it is not a permission step.

## 1. Undo substrate (S)

- **Journal (built in step 2).** The `catalog_actions` table (`migrations/030_catalog_actions.sql`,
  port `src/shared/contracts/catalog-action-repo.ts`, adapter
  `src/shared/infra/postgres/catalog-action-repo.server.ts`):
  - `id`, `kind`, `at`, `actor`;
  - `status`: `intent`, `applied`, `reverted` or `failed`;
  - `targets`;
  - `postconditions`: what must stay true, stored with the action for the record. Nothing reads
    them: blame reads the markers on the data (§9), and the merge loop re-runs its gate on both
    groups just before it writes;
  - `forward` and `inverse`: each a list of whole-document ops
    `{collection, id, expectedRevision, doc}` (`doc` null deletes). `forward` holds the new
    documents and, once applied, `left`: the revision each target was left at. `inverse` holds the
    documents as they were. There is no patch format: a whole document is exact;
  - `evidence`, `ledger_event_id`, `reverted_at`, `reverted_by`.

  Each action is written as intent, apply (with the existing revision check), applied, ledger
  (`runCatalogAction` in `src/shared/infra/autonomy/catalog-actions.server.ts`). A crash leaves an
  intent, and `recoverIntents` either marks it applied (the whole forward state is stored) or
  restores the part that was written and marks it failed. The decisions are the pure functions in
  `src/shared/infra/autonomy/catalog-action-plan.ts`. Nothing calls the journal yet except tests;
  steps 3 and 4 will.

- **`reversed_by` is written.** The column and its readers already exist
  (`migrations/018_autonomy_events.sql`, the `/autonomy` page), but no code sets it. A withdrawal
  event links back to the event it undoes, so the loop's survival count can be read from the
  ledger.
- **One `revertAction(id)`.** It runs the stored inverse only while every target is still at the
  revision the action left. If a document changed since, it returns a `conflict` and writes
  nothing; the caller (a loop's recheck) re-runs its gate on the current data. Reverting twice does
  nothing.
- **Layering.** Contract and domain types go in `shared/contracts`. SQL goes only in a postgres
  adapter, reached through a port from `serverServices()`.

## 2. Merge as a redirect (L)

**Model.** Add to `Drone`: `mergedInto`, `mergedAt`, `mergeAuto` (evidence, `checkedAt`,
`revokedAt`) and `mergeReview` (the analyst verdict). A merge sets `donor.mergedInto = keep.id` and
moves nothing. Claims, aliases, relations and activity stay on the donor's document.

**One reader.** A new pure module in `entities/drone` (identity group) provides:

- `canonicalId(id, catalog)`, which follows `mergedInto` with cycle detection;
- `groupMembers(id)`;
- `virtualEntry(group)`: a tolerant read union that dedupes claims by id and never throws.

Do not reuse `mergeDronePair` for this. It chooses fields by heuristics, and its `mergeSpecs` throws
on duplicate or ambiguous claims, so reusing it would break a dossier at read time.

**Read path.** The catalogue adapter returns canonical entries with the group's union, so features
do not change. Consensus runs on the union. Merged members are hidden from the list and search, or
shown with "merged into X".

Code that must canonicalise:

- pipeline matching: the pipeline files a new claim under `canonicalId(matchId)`;
- `catalogNames`;
- alias rival detection in `src/entities/drone/alias-support.ts`, which skips other members of the
  group;
- `duplicateGroups`;
- relation targets in `src/entities/drone/system-hierarchy.ts`;
- `src/entities/drone/origin-audit.ts` and `src/entities/drone/family-audit.ts`;
- the new-id collision check in `src/shared/infra/catalog/split.ts`;
- the claim operations in `src/shared/infra/catalog/claims.ts`, which find the document that holds
  a claim id (`ownerOf(claimId)`).

**Undo.** Clear `mergedInto` and write `merge_auto_unapplied`. Claims filed after the merge stay on
the canonical entry, except those whose quote names only the donor's names. Those posts are
re-queued, as `aliasReplayTargets` in `src/entities/drone/claim-lineage.ts` does for aliases.

**Built in step 3.** `mergedInto`, `mergedAt`, `mergedBy` and `mergeReason` are on `Drone`
(`mergeAuto` and `mergeReview` wait for the loop in step 4). `catalogueView` in
`src/entities/drone/identity-group.ts` is the one reader, memoised per stored list; `useDrones`,
its server snapshot, search, ingest matching and verification read it, and every write path refuses
an entry carrying `viewOf`. The analyst's merge sets the redirect, `svc.catalog.unmerge` clears it
(dossier and duplicates panel), and the old hard-merge code is gone. Step 4 added the undo's re-filing
(below). The server loops (alias, relation) read names and rivals from the merge groups
(`catalogueOf`).

**Scope.** The analyst button becomes a redirect too. The redirect applies to new merges only:
earlier merges deleted their donors and cannot be restored (`mergedFromId` on the evolution event
only identifies them). `removeDrone` stays destructive for now. A tombstone (`removedAt`, hidden
from lists, with a separate purge) is a later step.

## 3. The merge loop (M)

**Candidates:** `duplicateGroups`, a shared Wikidata id, `same_as` proposals from the system
review, the `merge` proposals from `familyProposals`, and the tension queue (§7).

**Strong reasons.** At least one must hold. A model's opinion is never one of them.

- the same Wikidata id;
- two independent sources state that the names are equivalent (reuse `aliasSupport` on the pair's
  names);
- one entry's name is a verified alias of the other entry, and the first entry is a stub (at most
  one claim) or its name appears among the other entry's verified aliases.

An equal `phoneticKey` alone was not a reason when this was written. It is one now, narrowly
(`sameNameSpelling` in `src/entities/drone/merge-gate.ts`, added with the queue and duplicate
work): the two entries' own names fold to the same key of at least five characters (or differ only
by a plural), carry the same number groups, and the designation parser does not hold them apart.
With both origins known and equal it is a reason; with an origin unknown it is a reason and a
caution; with origins known and different it is no reason. Every hard block below still applies.
A fifth reason, `jury`, is described in §4.

**Hard blocks.** The list is small and semantic:

- an active relation between the two entries;
- `distinctFrom` on either side;
- `mergeReview` rejected;
- different Wikidata ids;
- designations that differ by number (Shahed-136 and Shahed-238) with no equivalence statement
  naming both;
- different `systemClass` (a family umbrella against a platform);
- an analyst-confirmed origin on one side that contradicts the other;
- consensus figures far apart (see the caution below) when no two sources state the names
  equivalent. A shared Wikidata item or a stored alias can name a family or a sibling variant, so
  only the reports lift this block, and then the difference stays a caution. (Added after step 6.)

**Cautions.** A caution keeps the merge at cap 1 and puts it first in the jury's sample (§4); it does
not refuse the merge:

- consensus figures that differ beyond the per-attribute tolerance (`toleranceFor`) on any
  semantic where both entries have at least two confirmed sources;
- different `domain` or `flightProfile`;
- a merge that would join more than 200 claims, or a group above four members.

**Mechanics.**

- Switch `identity_merge`; job `identity:merges` in `src/shared/contracts/scheduled-tasks.ts`.
- Ledger kinds `merge_auto_applied` and `merge_auto_unapplied`, added to `AUTONOMY_EVENT_KINDS` in
  the same change as the code that writes them.
- Each run withdraws first, then applies; every action is rechecked every 24 h; the cap comes from
  the contract.

**Built in step 4.**

- **Gate.** `src/entities/drone/merge-gate.ts` is pure: `mergeCandidates` (duplicate groups, a shared
  Wikidata item, `same_as` proposals, the family audit's `merge` proposals), `chooseKeeper` (more
  claims, then the older entry, then the lower id) and `mergeGate`, which returns `{ pass, keepId,
donorId, reasons, blocks, cautions, evidence }`. The strong reasons, hard blocks and cautions are
  those above. Differences from the text: the third strong reason is "the donor's name is a _stored_
  verified alias claim of the keeper" (not the synthetic claim a view adds, and without the stub
  condition); an active relation includes the legacy `variantOfId` link; two sources that tie the
  donor's name to a third system turn the equivalence reason off (they do not block by themselves);
  a withdrawn auto merge of the pair is blocked until its evidence count
  (`MergeAutoDecision.evidenceCount`) exceeds the count at withdrawal, which is the §8 re-apply rule
  for merges.
- **Loop.** `src/shared/infra/identity/merge-promotion.server.ts` (switch `identity_merge`, job
  `identity:merges` at `:40`, `tasks/identity/merges.ts`). Order: settle undone merges, recheck auto
  merges older than 24 h (withdraw and write `merge_auto_unapplied` when the gate no longer
  passes), then merge up to `readLoopCap("identity:merges", ...)`, at most one cautioned merge a
  run, at most 30 pairs whose reports are read. A pair already blocked, or with a reason from the
  catalogue alone, costs no read. Candidates are visited from a start that moves each hour, so a
  run needs no memory of where it stopped. When the donor's own name neither settles the pair nor
  is tied to a third system, the reports are read again under up to three of its verified aliases
  (`donorSearchAliases` in `merge-gate.ts`: not generic, not a family name, not a short form of the
  donor's name, claimed by no other entry; a transliteration counts). Each alias read counts
  against the 30. The first alias that two sources and no rival tie to the keeper is the evidence,
  recorded as `mergeAuto.evidence.readUnder`; it lifts a numbered-sibling block only when the
  alias carries a number itself.
- **One write.** The merge is a `runCatalogAction` on the donor's document only: the forward doc
  carries `mergedInto`, `mergedAt`, `mergedBy: "auto"`, `mergeReason` and `mergeAuto` (reasons,
  quotes, source counts, cautions, `checkedAt`, `revokedAt`); the inverse is the document as it was.
  The loop never writes a view. Just before the write it reloads the catalogue and runs the gate
  again on both groups as stored then, with the reports it already read: only the donor's write is
  revision-checked, so a block the keeper gained meanwhile is caught here. A withdrawal clears the redirect with a revision-checked write and
  keeps `mergeAuto` with `revokedAt` and `revokedReason`, because the "withdrawn" block needs its
  evidence count. It does not call `revertAction`, which would restore the document without that
  history, so the journal row stays `applied`; the ledger events are the record of the withdrawal.
- **Analyst override.** `unmergeDrone` on an entry with `mergedBy: "auto"` records
  `mergeReview: { verdict: "rejected", with: keeperId }` and `revokedAt` on `mergeAuto`, and the
  gate refuses that pair for good. The browser cannot write the ledger, so the undo leaves a
  `mergeUndone` marker (`unrecorded` for an auto merge) and the loop's next run writes
  `merge_auto_unapplied` with actor `analyst`, also with the `identity_merge` switch off: the switch
  stops merging, not the settling of an analyst's undo. An analyst's own merge is never rechecked.
- **Re-filing.** `mergeRefileTargets` in `src/entities/drone/merge-refile.ts` picks claims on the
  keeper's group whose report is dated on or after `mergedAt`, whose quote names a donor-only name
  and none of the keeper's. Claims record the report's date, not the time they were filed, so a
  report dated before the merge that was read after it stays where it is. The loop re-queues up to
  200 posts (`requeueForReanalysis`) for any undo, analyst's or its own, and removes `mergeUndone`.
  An undo leaves `mergeUndone` until then, so the byte-equality proof of step 3 holds after the
  loop has settled; `merge-drones.test.ts` ignores the marker.
- **Dry run.** `scripts/report-merge-candidates.ts`, read-only, from a database or `--file`.

## 4. AI as a brake, not a gate (S)

A daily task, `identity:jury`, samples applied identity actions. Cautioned actions come first, then
a random sample. It never decides whether a loop may act. When both readers independently say
`different` (or, for a split, `same`), each quoting a sentence that appears in the post, the action
is withdrawn and counts as a reversal. Any other answer changes nothing.

- **Independent readers.** Record the exact model id. Reject a reader from the same model family
  as the one that made the decision or as the other reader, not only one from the same provider.
- **Blind readers.** Neither reader is told which decision is being checked, or what the other
  reader said. Each gets the two entries' names, quotes and figures, and answers `same`, `variant`,
  `different` or `unclear`.
- **Hard controls.** Mix in hard negatives: same-family variants (Geran-2 and Geran-3), the same
  designation from different countries, and alias collisions. Report each reader's error on them,
  computed like `src/entities/drone/verifier-controls.ts`. A reader whose control error is above
  budget gets no vote.
- **Budget.** It spends from the existing daily token ceiling under the purpose `jury`. It never
  reads the audit seed set.

**Built in step 9.**

- **Readers.** `src/shared/infra/identity/jury.server.ts` (switch `identity_jury`, job
  `identity:jury` daily at 00:40 UTC, while the day's token ceiling is fresh). The two readers are `JURY_READERS`
  (`provider:model,provider:model`), else deeprelay's tier-1 and tier-2 models (DeepSeek v4.1
  Flash and GLM 5.3 Flash). The run refuses two readers of one model family (`modelFamily`). Each
  call is pinned to its provider and model (`ask` from the second reader), so a failure is a
  missing answer, never a silent switch of model. Identity decisions are made by deterministic
  gates, so no reader shares a family with the decision; they only have to differ from each other.
- **Blind question.** `src/entities/drone/identity-jury.ts` is pure. `juryPrompt` gives both entries'
  names, other names and figures, and up to two posts, and asks `same`, `variant`, `different` or
  `unclear` with one quoted sentence. It names no decision, and a control gets the same question.
  `readJuryReply` accepts a quote only when it is in the posts shown.
- **Hard controls.** `juryControls` builds them from the catalogue: negatives are numbered siblings,
  entries an analyst marked different, and merges an analyst rejected; positives are aliases an
  analyst confirmed under another spelling and merges an analyst made. `same` on a negative and
  `different` on a positive are errors. Each reader's decided answers and errors are summed from
  the `identity_jury_run` events of the last 30 days; a reader votes once it has 20 decided answers
  and its 95 % upper bound (`errorRateUpperBound`, as the audit computes it) is at most 10 %. Until
  both vote, the run only measures, and says so.
- **Withdrawal.** Up to ten decisions a run, cautioned merges first, then a draw that changes daily,
  none checked in the last 30 days. When both voting readers give the answer that says the
  decision was wrong (`different`, or `same` for a split), each with a quote found in the posts,
  the decision is withdrawn through `src/shared/infra/identity/withdraw-decision.server.ts`, the
  withdrawal the invariants and breaker also use (moved there from `invariants.server.ts`). Its
  ledger event is the loop's own with actor `identity:jury`, so it counts as a reversal and lowers
  the loop's cap.
- **Budget.** Tokens are recorded as `jury` under the verifier's daily ceiling. The jury never
  reads the audit seed set.
- **Duplicate jury (added later).** The same two readers decide possible-duplicate pairs the gate
  leaves undecided (`src/entities/drone/duplicate-jury.ts`,
  `src/shared/infra/identity/duplicate-jury.server.ts`, switch `identity_duplicate_jury`, job
  `identity:duplicates`). Agreement on "same" with quotes naming both entries is the gate's `jury`
  reason (always a caution, no block lifted, one merge a run); agreement on "different" writes
  `Drone.distinctAuto`, which the brake samples and the invariants and the loop's own check
  withdraw. The brake described above still only withdraws.
- **CI fixtures.** `src/test/identity-fixtures.test.ts`: numbered siblings, modifications, base
  and model (with LOCUST), and transliteration pairs, with the designation each must parse to and
  whether the merge gate passes on the names alone and with two sources equating them. CI runs it
  with the rest of vitest.
- **Breaker issue.** `src/shared/infra/identity/breaker-issue.server.ts`: when the breaker pauses a
  category and `BREAKER_ISSUE_REPO` and `BREAKER_ISSUE_TOKEN` are set, one issue per category
  (label `identity-breaker`), carrying only the category, the cap's reason, the decision keys taken
  back and invariant counts. Unset, nothing is sent.

## 5. Splits (M)

**Detector (conflation).** For each entry with two or more name forms, partition its claims by the
name form their quote uses (`distinctiveWords` in `src/entities/drone/variant-split.ts`). Split off
a name form N when both of these hold:

- N is used by at least two independent sources;
- either at least two sources say N is a variant, upgrade or version of the entry (reuse
  `relationSupport` with N as the child), or claims quoting N disagree with the rest beyond
  `toleranceFor`, with at least two sources on each side.

**Action.** It is one journaled action:

1. Create the child entry.
2. Move the alias and claims with the existing moves, which keep the source as rejected evidence.
3. Add an automatic `variant_of` relation.

**Undo.** The inverse covers all three steps: remove the relation, return the moves, then set
`child.mergedInto = parent`. Split and merge are inverses through the redirect, so nothing is
deleted.

**Mechanics.** Switch `identity_split`; ledger kinds `split_auto_applied` and
`split_auto_unapplied`.

**Built in step 7.**

- **Gate.** `src/entities/drone/split-gate.ts` is pure. `splitCandidates` offers an entry's
  verified alias that no analyst ruled on, that the alias loop did not apply, that no other entry
  answers to, that has words the entry's own name lacks (`distinctiveWords`) and is neither generic
  nor a family name, and that has figures filed through it (`aliasReplayTargets`). An entry that is
  a merge group of other systems is left out. `splitGate` passes on `relationGate` over
  `relationSupport` with the name as the child: two independent sources state it is a variant of
  the entry, none contradict it.
- **Loop.** `src/shared/infra/identity/split-promotion.server.ts` (switch `identity_split`, job
  `identity:splits` at `:47`, `tasks/identity/splits.ts`). Order: record analysts' undos (also with
  the switch off), recheck splits older than 24 h, then split up to
  `readLoopCap("identity:splits", ...)` (at most 5), at most 20 archive reads a run, candidates
  with the most figures filed through the name first, from a start that moves each hour.
- **One action.** The parent without the name and the new entry are written by one
  `runCatalogAction` (`split_auto`), inverse the parent as it was and no entry. The new entry
  (`<slug>-split`) is a `variantEntry` of the parent with an automatic `variant_of` relation
  (`autoApproveRelation`, resting on the same support) and `splitAuto`: what it rested on and
  exactly what it took from the parent, with the positions. The posts whose figures were filed
  through the name are then handed back for reading (`requeueForReanalysis`, at most 200), so the
  pipeline files them under the new entry.
- **Undo.** `unsplitDocs` redirects the new entry into the parent (`mergedBy: "auto"`), withdraws
  its relation and puts the name back where it was; split then undo leaves the parent byte-equal
  (ignoring `updatedAt`). The recheck withdraws when the relation was withdrawn or the reports no
  longer state it; the breaker covers the `splits` category through the same `withdrawSplit`. A
  split returns by the §8 rule into the same entry. An analyst undoes a split by merging it back:
  the loop records `split_auto_unapplied` with actor `analyst`, sets `splitReview`, and never
  splits that name off that parent again. An analyst who rules on the relation takes the pair over.
- **Differences from the text above.** No claim is moved with the analyst's moves: those stamp
  each moved claim and alias with an analyst review, which an automatic split must never write.
  The re-reading files the figures instead. A split on figures that disagree, without a report
  stating the variant, is not built: it would make an entry whose relation to the parent no source
  states. Merge groups are not split.

## 6. Origin, family and versions (S–M)

**Origin.** This is the one place that stays strict. A majority of reports is how Geran-2 (an
Iranian design built in Russia) ends up wrong.

- **Fill.** An unknown origin is filled when the reports agree and none disagree, as today, but now
  with an `originAuto` marker (previous value and sources). `repairDrone` is pure, so it sets the
  marker; `repairCatalog` returns each fill it wrote (`originFills`, none in preview) and its server
  caller, `fetch-posts.server.ts`, writes the `origin_auto_applied` event, because the repair module
  is not server-only.
- **Change.** The loop changes a stored origin only when no report supports the stored country. A
  report that explicitly names a different role (designer, manufacturer or operator) is recorded
  as that role and does not count as a vote.
- **Disputed.** When two countries each have support, both are shown as disputed and the stored
  value is never flipped.
- **Blocked.** A loop never touches an origin the analyst confirmed in `originReview`.

**Family class.** Set `systemClass = "family"` with a `classAuto` marker and a ledger event only
when all three hold:

- the base name is used generically in reports;
- the base has few or no specs of its own;
- at least two entries are verified `variant_of` children of it.

The condition is recomputed nightly, and the class is withdrawn when it stops holding. Mavic 3, a
platform with variants, must not pass.

**Designation parser.** A pure parser in `entities/drone` reads base, number, suffix, block and
modification (Lancet-3M, Orlan-10, Block II). It produces candidates for the relation and split
gates. It is never evidence and never a source. X-3 and X-3M can be different systems.

**Built in step 8.**

- **Designation parser.** `src/entities/drone/designation.ts` is pure. `parseDesignation` reads
  the base, the numbered model, its suffix, a block or mark, and a modification, with descriptors
  ("Laser Weapon System", "лазерна система") and trademark signs left out and every word folded by
  `phoneticText`. `designationRelation` names a pair `same`, `base_and_model`, `different_model`,
  `different_modification` or `unrelated`. It is used in two places and is never evidence:
  - the merge gate reads the entries' own names (not aliases). A bare base and a numbered model of
    it is a hard block that no report lifts, since "LOCUST" is said of LOCUST X3 as loosely as
    "Lancet" of Lancet-3, and the variant relation says what they are. Another modification of the
    same model (Lancet-3, Lancet-3M) joins the numbered-sibling block, which two sources equating
    the names lift;
  - `relationCandidates` adds each entry named as a numbered model of another entry's bare base,
    for the relation loop to read the archive about.
    Split candidates are every verified alias already, so the parser adds none there.
- **Stored-alias reason.** A verified alias flagged as another entry's name
  (`conflictWithDroneIds`) is no longer a merge reason. This is how the first live merge went
  wrong: LOCUST X3 carried the older LOCUST system's own name from the seed, already flagged, and
  the loop merged the two on it.
- **Origin.** `originProposal` marks a change `auto` when no report gives the stored country, every
  report gives one other, and no analyst has ruled. The repair applies it like a fill, with the same
  marker (`previous` is the old country), cap, re-apply rule and ledger event, and the reason names
  the change. `originStanding` gives the page its state: analyst, disputed (two countries with two
  reports each, never flipped), set by the system, or stored. The role split (designer,
  manufacturer, operator) is not built: no extraction reports a role yet.
- **Family class.** `src/entities/drone/family-class.ts` is pure. `familyClassGate` passes when two
  or more entries are verified variants of the entry, it has at most three well-sourced figures of
  its own, its name has no numbered designation, and two independent sources use the name
  generically (`genericUse`: a plural, a type or family word, or a plural class noun). The loop is
  `src/shared/infra/identity/family-promotion.server.ts` (switch `identity_family`, job
  `identity:families` daily at 02:05, at most 3 a run from its own ledger). It rechecks a class
  older than 24 h, and withdraws it when the gate stops passing. The marker is `classAuto`; the
  events are `family_class_auto_applied` and `family_class_auto_unapplied`; the breaker has a
  `families` category; invariant `family_unsupported` withdraws an automatic family that lost its
  variants or has a numbered name. An analyst who sets or clears a class writes `classReview`, and
  the loop never touches that entry again.

## 7. Candidate generation: the tension queue (S)

Removing gates only helps when the loops have candidates. A deterministic queue ranks entries by
tension:

- duplicate-group membership;
- alias conflicts (`conflictWithDroneIds`);
- disputed consensus;
- origin disputes;
- unread `same_as` proposals;
- name-form partitions (§5);
- designation-parser candidates.

The merge, split and relation loops read the queue head first. `nextReviewTarget` takes the AI read
from the same queue, so the model budget goes where the catalogue is most inconsistent, not to the
oldest entries.

**Built in step 6.**

- **Queue.** `src/entities/drone/tension.ts` is pure: `tensionQueue(stored, view)` returns the view
  entries with a score above 0, highest first (ties by id), each with its `reasons`
  (signal, weight, detail). Signals today: duplicate-group membership (`duplicateGroups`), alias
  conflicts (candidate claims with `conflictWithDroneIds`), disputed consensus (`consensus().disputed`
  per attribute), origin disputes (`originProposal` of kind `change`, and the `origin_unsupported`
  invariant), `same_as` proposals with no merge applied and no rejection for the pair (the
  proposer and the other entry both score), and the `phonetic_twin` invariant. Weights are
  `TENSION_WEIGHTS`; a signal counts at most `TENSION_REPEAT_CAP` times for one entry. A merged donor
  is not an entry. `tensionScores` indexes the score by view id and by every stored id behind it.
- **AI read.** `nextReviewTarget(drones, now, scores?)` first decides which entries are due (never
  read, or gained claims, or older than `REVIEW_AGAIN_MS`), then takes the highest tension among
  them; with no tension among the due it keeps the old order. An entry that is not due is never
  picked, so the budget cannot re-read one entry every run.
- **Merge loop.** Candidates are sorted by the sum of the two entries' tension, highest first; the
  hourly moving start stays as the tie-break (stable sort). A pair whose reports were read and
  refused is noted on the lower id's document (`Drone.mergeChecks`, newest 20, `updatedAt` unchanged) and
  skipped for `REFUSED_PAIR_MS` (24 h), so a tense pair that keeps failing cannot take the 30
  reads every hour. A pair blocked without reading the reports costs no read and is not noted.
- **Relation loop.** Pairs are sorted by the child's tension, highest first (stable).
- **Differences from the text above.** Phonetic twins needed no new candidate source:
  `duplicateGroups` already groups names with one phonetic key, so `mergeCandidates` produces them
  (a test pins it); they stay candidates only. Name-form partitions and the designation parser are
  steps 7 and 8 and are not signals yet. The split loop does not exist yet.

## 8. Re-apply and flap damping (S)

- **Re-apply.** A withdrawn decision may return when it has more independent sources than it had
  when it was withdrawn. Today a revoked automatic alias is final unless a person approves it.
- **Cool-down.** A target that is applied and then withdrawn waits 1, 2, 4, then 8 days before it
  may return. After the third flap it is shown as `disputed` and waits for a new kind of evidence (a
  Wikidata id, a third source).

**Built in step 6.**

- **One rule.** `src/entities/drone/reapply.ts` (pure) serves alias, variant relation, merge and
  origin fill. Every automatic withdrawal goes through `withdrawal()`, called inside
  `autoRevokeAlias`, `autoRevokeRelation`, `withdrawnMergeDoc` and `withdrawOriginFill`, so the loops'
  own rechecks, the invariant runner and the breaker all count flaps. The marker gains `flaps` and
  `peakEvidence` (the most independent evidence it rested on, at an apply or a withdrawal; sources
  for alias and relation, `evidenceCount` for merge, reports for origin). The revoke functions take
  an optional count read at the withdrawal; without it the peak is the count it was applied on.
- **Return.** `reapplyCheck`: no analyst ruling (`review`, `mergeReview`, `originReview` block for
  good), strictly more evidence than the peak, and the cool-down since `revokedAt` passed (1 day after
  flap 1, 2 after flap 2). A new marker keeps `flaps` and `peakEvidence` (`carriedHistory`).
- **Disputed.** From the third flap (`isDisputed`) it needs two more than the peak and the 8-day
  cool-down. The dossier shows a `disputed` tag beside "withdrawn by the system" for an alias and a
  relation.
- **Loops.** The alias and relation loops take withdrawn claims as candidates once the cool-down is
  over (and still only once a day, by `autoCheckedAt`); `autoApproveAlias` and `autoApproveRelation`
  enforce the rule. A pair the gate passes but the rule refuses is noted as checked. The merge gate's
  withdrawn block and `originFillAllowed` use the same rule (`pastMerge` finds the marker on whichever
  document was the donor). A return writes the normal `*_auto_applied` event with `reapplied: true` and
  `flaps` in `after` (an origin fill's event is written by `fetch-posts.server.ts`). The survival cap
  is unchanged.
- **Differences from the text above.** One `peakEvidence` field instead of a separate count at
  withdrawal. The cool-down for flap 3 is 8 days, not 4: a decision disputed from the third flap
  waits the longest wait. The "new kind of evidence" for a disputed decision is two more independent
  sources; a Wikidata id already is a merge reason and counts in the merge's `evidenceCount`.

## 9. Invariants and breaker (M)

A nightly deterministic check of the catalogue:

- a verified alias belongs to one identity group only;
- `relationProblem` finds nothing;
- no `distinctFrom` pair sits inside one merge group;
- no active `variant_of` joins two members of one group;
- no stored origin lacks every supporting report unless the analyst set it;
- two canonical names never share a `phoneticKey` unless they are marked distinct.

A violation is blamed on the autonomous decision whose marker made it possible (built in step 5,
below); that decision is withdrawn and counts as a reversal. A violation that no decision owns is
reported, not fixed.

The breaker, task `identity:breaker`, runs like
`src/shared/infra/evaluation/rule-sandbox-supervise.server.ts`. When the contract says a category
pauses, the breaker stops it from applying, then reverts its suspect actions newest first, which is
reverse dependency order.

**Built in step 5.**

- **Invariants.** `src/entities/drone/catalog-invariants.ts` is pure: `catalogInvariants(stored, view)`
  returns `Violation[]` (`invariant`, `targets`, `detail`, `owner`) for the six checks above. The owner
  is read from the markers on the data, never from a journal row: the newest autonomous decision
  that made the violation possible (an auto-verified alias that no analyst reviewed, an auto
  relation, an auto merge on the way between the two entries, the `originAuto` fill). An analyst's
  decision is never an owner, so a violation only analysts made is reported. The phonetic twins
  check never has an owner.
- **Runner.** `src/shared/infra/identity/invariants.server.ts` (`runInvariantsAndBreaker`, switch
  `identity_invariants`, job `identity:invariants` at `30 2 * * *`, `tasks/identity/invariants.ts`).
  Each withdrawal goes through the owning loop's own code: the pure revoke
  (`autoRevokeAlias`, `autoRevokeRelation`, `withdrawnMergeDoc`, `withdrawOriginFill`,
  `revokeKeyMapping`), the loop's exported ledger-event builder, and the loop's re-filing (alias
  replay `requeueAliasPosts`, merge `settleUndoneMerges`). The reason is `invariant <name>: <detail>`
  or `breaker: <loop cap reason>`, the actor `identity:invariants`. At most 20 withdrawals for
  violations a run, 50 for the breaker. It writes stored documents at the revision it read, never a view.
- **Breaker.** For each category (aliases, relations, merges, origin, spec keys) the runner reads
  `readLoopCap`. A cap of 0 means the loop has already stopped applying (it reads the same cap), so
  the runner then withdraws the decisions applied in the last 24 hours that still stand (no
  `reversed_by`, not ruled on since), newest first. The withdrawal links to the applied event, so
  it counts as a reversal and the pause lasts until the loop's own 7 day restart.
- **Heartbeat.** `identity_invariants_run` (a heartbeat kind, pruned) carries the counts per invariant,
  the withdrawals, the report-only count and the paused categories.
- **Origin withdrawal.** `origin_auto_unapplied` pairs with `origin_auto_applied` in `WITHDRAWAL_OF`.
  `withdrawOriginFill` restores `originAuto.previous` and sets `revokedAt`; `repairDrone` does not
  fill the same country again until more reports give it than `originAuto.reports`.
- **Dry run.** `scripts/report-invariants.ts`, read-only, from a database or `--file`.
- **Differences from the text above.** The task is one job, `identity:invariants`, not a separate
  `identity:breaker`. Blame reads markers, not journal `postconditions`, because only merges are
  journaled and the other loops write no journal row. For a variant link inside a group the newer of
  the auto merge and the auto relation is blamed. The origin fill reads the same cap
  (`readLoopCap("identity:origin", ...)` in `sources:sync`, up to `MAX_ORIGIN_FILLS_PER_RUN` in
  `src/shared/infra/ingest/repair-catalog.ts`), so a paused origin category stops filling before
  the breaker reverts; the no-refill rule above stops the same evidence from flapping. Spec keys are covered by the breaker only: no
  invariant names them.

## 10. Where heuristics, AI and GitHub Actions fit

| Part                                        | Does                                                                                                                                                                                                                    | Never does                                                                          |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Heuristics (pure `entities` code)           | Candidates, gates, invariants, designation parsing, consensus                                                                                                                                                           | Call a model                                                                        |
| AI (through the existing proxy and ceiling) | Read posts to propose names and relations; brake applied actions (§4)                                                                                                                                                   | Decide that a loop may act; read the seed set                                       |
| Scheduled tasks in the app                  | Every data change, with journal and ledger                                                                                                                                                                              | Depend on GitHub being up                                                           |
| GitHub Actions                              | CI runs a regression suite of tricky identity fixtures (Shahed-136/238, Geran-2/3, Lancet-3/3M, Orlan-10/30, transliteration pairs) on every gate change. When the breaker pauses a category, the app may open an issue | Touch the production database; merge a PR; hand an agent free text taken from posts |

An issue opened by the breaker carries structured data only: category, action ids, invariant names
and counts. Post-derived text in the ledger is data, not instructions, and never reaches an agent
that writes code.

Caps come from the contract. Gate thresholds live in code with hard bounds. No loop tunes its own
thresholds: a learner that can move the gate that measures it would game the measure.

## 11. Bugs to fix first

- `mergeDronePair` drops `originClaims`, `originReview`, `identityReview` and `organizationLinks`,
  and keeps only the kept entry's `reference`. The donor's Wikidata id should go to `alsoIds`.
- `mergeDrones` and `duplicateGroups` ignore `distinctFrom`.
- `act()` in `src/features/families/families-page.tsx` does not await the Promise, so a failed merge
  shows "Merged".
- `linkVariant` in `src/entities/drone/merge-intelligence.ts` writes `variantOfId` without checking
  `declined` or `relationProblem`.
- `CATALOG_REPAIR` is read from `process.env` in `src/shared/infra/sources/fetch-posts.server.ts`.
  It moves to `switches.server.ts`.
- Built in step 1: every item above except the next one. `reversed_by` is set by
  `recordAutonomyEvent` through `LedgerRepo.markReversed` (pairs in `WITHDRAWAL_OF`).
- `candidate_auto_merged` is written as `reversible: false`
  (`src/shared/infra/autonomy/catalog-decisions.server.ts`). Record the claim ids it added so it can
  be undone.

## 12. Order of work, and what proves each step

| #   | Step                                                                            | Size | Proof                                                                                                                                                               |
| --- | ------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Bugs (§11); `reversed_by`; origin-fill marker                                   | S    | A test per bug; a pair merge keeps every field                                                                                                                      |
| 2   | Journal, `revertAction`, survival cap read from the ledger (built)              | S    | A crash between intent and apply recovers; reverting twice does nothing; the cap follows reversals                                                                  |
| 3   | Redirect merge, one reader, read path; analyst merge becomes a redirect (built) | L    | Merge then undo leaves every document byte-equal (ignoring `updatedAt`); a claim filed after the merge survives the undo; a broken claim does not break the dossier |
| 4   | Merge loop at cap 1 (built)                                                     | M    | Every hard block has a test; cautions keep the cap at 1                                                                                                             |
| 5   | Invariants and breaker (built)                                                  | M    | A planted violation withdraws the decision whose marker it rests on; a paused category stops before reverting                                                       |
| 6   | Tension queue; re-apply and flap damping (built)                                | S    | The queue head is the most inconsistent entry; a revoked alias returns after a third source                                                                         |
| 7   | Split detector and journaled split (built)                                      | M    | Split then undo leaves the parent byte-equal and removes the relation                                                                                               |
| 8   | Origin rules, family class, designation parser (built)                          | M    | An analyst's origin is never touched; a disputed origin is never flipped; Mavic 3 does not become a family                                                          |
| 9   | AI brake with hard controls; CI fixture suite; breaker issue (built)            | S    | Control error per reader is reported; gate fixtures pass in CI                                                                                                      |

**Judged by** (all read from the ledger and the catalogue, never from a person):

- duplicate groups remaining;
- identity actions applied per day;
- reversal rate per category;
- flaps;
- invariant violations.

The aim is that applied actions go up while the reversal rate stays low.

## 13. Rules this plan changes (the owner accepts them by merging)

- **AGENTS.md "Autonomy and identity".** Merges and splits may apply on their own, as redirects
  with a journal and the contract above. A loop's cap may come from the survival of its own
  actions in the ledger, with no analyst reviews. Origin follows §6.
- **Unchanged.** Risk tiers and `AUTO_APPLY_TIERS` in `src/shared/contracts/proposals.ts` stay as
  they are. Identity loops act through their own switches, as aliases do today.

## What not to do

- Do not add a review step, a shadow period or a person's queue in front of a loop.
- Do not make a model the reason a loop may act. A model proposes and brakes; it never permits.
- Do not delete a document in any loop. Retire it with `mergedInto` instead.
- Do not let a loop tune its own thresholds.
- Do not extend forward provenance or the semantic registry.
- Do not let the jury or any learner read the audit seed set.
