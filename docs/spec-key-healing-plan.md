# Healing the spec keys

Status, 2026-12-06: steps 1 and 2 are built, 3 to 5 are not. Measured on a read-only dump of the catalogue.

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
- Not built: no analyst verdict exists for a key mapping, so there is no earned-trust stop yet;
  the gate's narrowness and the unit check on every run stand in for it.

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
4. **Qualifiers.** `engagement_range_low_altitude` is `range.engagement` with the qualifier
   "low altitude". Store the qualifier on the claim instead of minting a key, so consensus compares
   like with like and the key count stops growing. This is the one step that changes the data
   model; do it after 1 to 3 have shown how many keys remain.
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

A mapping that an analyst undoes counts against the kind (earned trust, category `spec_key:auto`).
The measure is the number of distinct semantics in use and the share of claims on a key with a
semantic, read from the same dump this note was made from.
