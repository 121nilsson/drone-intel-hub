# Plan 1: figures of something the system carries

Part of the [lift plan](lift-plan.md). Lands before plan 2 is switched on.

## Problem

Run through `identityCheck` on 2026-12-23, with the K7 as the entry:

| Text                                                                                                  | Verdict                 |
| ----------------------------------------------------------------------------------------------------- | ----------------------- |
| The Kestrel K7 carries the MAM-L missile with a range of 8 km.                                        | pass, `identity.direct` |
| The Kestrel K7 can fire guided missiles with a range of 8 km.                                         | pass, `identity.direct` |
| The Kestrel K7 is powered by an engine that weighs 8 kg.                                              | pass, `identity.direct` |
| The Kestrel K7 is a tactical drone. The larger Kestrel K9 followed in 2025. It has a range of 300 km. | pass, `identity.post`   |

The sentence names the system, so the figure is taken as its own. Only the extraction prompt guards
against it. The fourth is the known gap in AGENTS.md open item 1; plan 2 handles it for searched
pages only.

**It has done little harm so far.** Of 1,301 confirmed measured claims, 11 have a quote with a
munition word near the figure, and most of those are right (a warhead's own weight). The reason to do
it now is plan 2: 8 of 40 systems in the web test had a sibling's, a base vehicle's or a munition's
figure on the page.

A second fault of the same kind: 7 confirmed measured claims hold no digit (HERO 120, range
"mid-range"), and an order size stands as "number of missiles = 400" (AIM-9X).

## Change

All of it makes the verifier stricter, which AGENTS.md principle 7 allows as a code change.

1. **Carried thing.** In `src/entities/drone/verification-identity.ts`, before the `identity.direct`
   pass: when the clause that holds the figure (`clauseAround` in
   `src/entities/drone/target-check.ts`) ties it to a munition, engine, sensor or carrier vehicle
   that comes after the system's name, the verdict is `uncertain` under a new rule. English,
   Ukrainian and Russian. It does not apply when
   - the attribute is about that thing (warhead, payload, munition count, engine power),
   - the entry is itself that kind of thing (a missile, a loitering munition, an interceptor), or
   - the noun is the entry's own class word ("the K7 missile has a range of 8 km").
2. **No number.** A measured attribute whose value has no digit and no number word is `uncertain`.
   "Eight hours" still passes.
3. **Order sizes.** A count whose clause has an order or delivery verb is not a property of the
   system: `uncertain`.
4. Add the first three texts of the table to `MUTATIONS`
   (`src/shared/infra/evaluation/verifier-known-answers.ts`) as wrong cases, in three languages, with
   a right case beside each. Record the baseline with `npm run verifier:baseline`.
5. Raise the verifier version, so the hourly run judges the stored claims again.

Nothing new is needed for switch, ledger or undo: this is a rule of the verifier and is reverted as
code. The second reader may still confirm what the rule holds, where it has a vote.

## First proof

`scripts/verifier-diff.ts` against the database, before merging. Read every confirmed claim that turns
uncertain (expect 10 to 40).

**Stop:** if more of those are right than wrong, narrow the wording once. If it is still so, keep only
points 2 and 3.

## Done when

The known-answer gate is green with the new cases, the diff's numbers are in the commit message, and
no system loses a right headline figure without that being named there.
