# Healing the spec keys

Status, 2026-12-06: all five steps are built (4 as a scope on the row, 5 as a key hint in the extraction prompt). Measured on a read-only dump of the catalogue.

## What was built, and what it found

- Step 1: the Specs page lists the measurements that have more than one key (29 of them), with the
  keys folded into each and a tag on the ones the system mapped.
- Step 2: `runSpecKeyHealing` (shared/infra/identity/spec-key-healing.server.ts, switch
  `SPEC_KEY_HEALING`, run by the `identity:aliases` task) maps a key that is a spelling variant of
  a key the rules already map: the same words in another order or form, at least two claims, units
  agree, never a count and never a one-word key. The mapping sits on the spec row (`semantic` plus
  `semanticAuto`), so withdrawing it restores the row exactly; ledger events `spec_key_mapped` and
  `spec_key_unmapped`. Capped at ten keys a run.
- **Yield: 3 candidates among the 593 unmapped keys, 1 passing.** The tail is mostly not duplicates
  spelled differently. `quantity`, `engine`, `role`, `rate_of_fire`, `propulsion_type` are
  different attributes. The loop is correct and cheap, and it will not shrink the key count by
  itself. What would is steps 3 to 5, below, and they need a decision about qualifiers first.
- Trust is the system's own, not an analyst's: the loop cap (`readLoopCap`, `shared/infra/autonomy/loop-cap.ts`)
  reads the loops' `spec_key_mapped` events and their withdrawals. It grows with mappings that
  survive a daily recheck, pauses both loops when more than half of the recent ones were withdrawn
  (withdrawing continues) and restarts them at one mapping a run a week after the last withdrawal.
  Analysts' undos within 30 days hold the loops at one (`specKeyCap`, `recentKeyVetoes`); nothing
  waits for one. Until 2026-12-17 a lifetime tally (`keyMappingTally` with `trustState`) sat on top
  of the cap: a key whose latest event was a withdrawal counted against the loops for ever, and once
  distrusted they could map nothing that would count for them again, so they stayed paused for good.
- Step 3: `runSpecKeyReview` (shared/infra/identity/spec-key-review.server.ts, switch
  `spec_key_review`, task `spec-keys:review`, every 30 min) asks a model which measurement each of
  twenty unmapped keys is. A reading is applied only when `modelMappingFit` passes on the data: the
  claims carry the measurement's unit (none in another, at least two in it) and the key or the claims'
  quotes name the measurement. Words the key adds beyond the measurement's own stay a `scope`, so a
  model-mapped key never folds into the plain figure. At most five a run, marker `semanticAuto.by`,
  ledger `spec_key_mapped` per key and one `spec_keys_reviewed` per run (which keys were asked, so a
  key is asked again when it gains claims, or once when its mapping was withdrawn after it was
  asked). The identity job's re-check runs the same gate and withdraws a mapping the data stops
  supporting. Same own-ledger trust stop. The catalogue repair leaves a row with `semanticAuto` as
  the loop wrote it: re-reading it with rules that do not know the key dropped the mapping,
  `regroup` then stored the key as its own semantic, and the re-check withdrew 7 of the first 10
  mappings for claims "in another unit" (2026-12-09 to 12-13).
  A key the reader calls the measurement itself ("narrower": false) is put to a _different_ reader on a
  later run; when both agree and no entry holds the key and the plain measurement with figures more
  than 5 % apart (`foldConflicts`), the scope is dropped (`semanticAuto.plain`) and the key folds into
  the plain figure. The re-check withdraws a folded mapping as soon as one entry shows two figures.
- Analyst override, a complement: on the Specs page each mapping the system made has an undo
  (`svc.catalog.withdrawSpecKey`). It restores the key exactly and leaves `keyVeto` on the row, so
  neither the spelling loop nor the model review maps that key again, and for 30 days the veto counts
  toward the brake that holds the loops at one mapping a run. Nothing waits for it.
- Loop memory (which keys were asked, pending synonym votes, trust) is read from the ledger by event
  kind (`LedgerRepo.byActions`), so a busy ledger of other kinds cannot push it out of the window.
- `scripts/report-spec-key-yield.ts` is the read-only dry run: against a database or a JSON dump it
  prints what the spelling loop would map, how many keys a model would be asked about, and an upper
  bound on what the data gate lets through, with no model call and no write.
- Step 5: the extraction prompt's user part lists the catalogue's most used key per measurement
  (`preferredKeys`, up to 40, on at least three entries) so the extractor files a figure under one
  instead of minting a spelling of it. The versioned system prompt is untouched.

- Step 4, built as a **scope on the spec row**, not on each claim: the key already says what its
  claims share, so `scope` sits beside `semantic` / `semanticAuto` on `SpecAttribute` and the
  claim model is unchanged. A key that holds every word of a known key plus others
  (`gross_weight_loaded` = `weight_gross` + "loaded") maps to that measurement with the extra words
  as scope; two or more claims must carry a parsed unit that agrees, and two equally close
  measurements mean no match. `sameAttribute`/`regroup` never fold rows of different scope, so
  consensus compares like with like. Withdrawing removes `semantic`, `semanticAuto` and `scope`.
  Every run re-reads each system mapping with the same matcher and withdraws one whose basis no
  longer holds (unit drift, or its words now stand for something else), ledgered as
  `spec_key_unmapped`: an earlier decision is corrected when the system knows more.

## What is there

- 708 distinct spec keys over 2,267 spec rows in 1,211 entries.
- `attributeSemantic` (`src/entities/drone/spec-engine.ts`, rules in `src/entities/normalization/semantic.ts`)
  already maps 115 keys onto 51 shared semantics, so the head is mostly unified: `range`, `max_range`
  and `range_max` are all `range.max`; `max_speed`, `maxSpeed`, `speed_max` are `speed.max`.
- 593 keys have no rule and keep their own name. They carry 849 claims, almost all one-offs
  (`quantity` 33, `engine` 20, `role` 11, then a long tail of two and three).
- `regroup` merges rows of one semantic inside one entry. It merges nothing today (2,267 rows before
  and after), because two keys of one semantic rarely meet in the same entry: the split is across
  entries ("range" on one, "max_range" on another).

So "far too many" is two different things:

1. **Same semantic, different key, across entries.** Healed in the data already; what is wrong is
   that the Specs page lists keys, not semantics, so it still shows 708 rows.
2. **A long tail of one-off keys with no semantic.** Real duplicates live here
   (`engagement_range_low_altitude`, `detection_range_micro_drones`, `compatible_caliber_60mm`,
   `unit_price_block_ii_a`), and some are not attributes at all but a qualifier folded into the key.

## Plan, smallest step first

1. **Show the semantic.** Group the Specs page by `attributeSemantic`, with the keys that fold into
   it listed under each row, and a count of claims and entries. No data change. This makes the
   sprawl readable and shows what is already healed.
2. **A rule learner for the tail, acting reversibly.** Same four things as for aliases:
   - _switch_ `spec_key_healing` in `shared/infra/autonomy/switches.server.ts`;
   - _gate_ that reads the data, not a model's say-so: a key maps to a semantic when (a) the
     semantic's dimension (`core-registry.ts`) equals the dimension of every claim's parsed unit in
     the key, (b) at least three entries use the key, (c) the key's words contain the semantic's
     head word after splitting on `_` and camelCase, (d) no other semantic fits equally;
   - _marker_: the mapping is stored as a runtime alias row (`discoveredBy`, `semanticBy: "auto"`,
     what it rested on) and written to the ledger (`spec_key_mapped`, `spec_key_unmapped`);
   - _reversal_: unmapping restores the key and re-runs `regroup`; claims keep their original key
     in `extractedKey`, so nothing is lost; a per-run cap and earned trust, as for aliases.
3. **Let a model propose, never decide.** `identity:review` already reads one system through its
   reports. A sibling reads a batch of unmapped keys with three sample claims each and proposes a
   semantic or "qualifier of semantic X". The proposal goes through the same gate in step 2; a
   model's answer alone changes nothing.
4. **Qualifiers.** Done as a scope on the row (see above).
5. **Stop minting keys.** The extractor should prefer an existing semantic over a new key
   (`extraction-gates.ts`): offer it the list of semantics in the prompt and drop a new key whose
   words match an existing one.

## What not to do

- Do not extend the offline semantic registry (`semantic-*` files, phase 3 notes). The live path is
  `semantic.ts`; the registry is evidence tooling nothing running reads.
- Do not merge two keys because their labels look alike: label rules are guesses, and two guesses
  agreeing folded "antenna elements (current)", "(planned)" and "(2027)" into one disputed figure.
  The gate above needs the unit dimension and use in several entries.

## How it is judged

A mapping that an analyst undoes counts toward the loops' 30-day brake, and a mapping the recheck
withdraws counts against the loop cap (category `spec_key:auto`).
The measure is the number of distinct semantics in use and the share of claims on a key with a
semantic, read from the same dump this note was made from.
