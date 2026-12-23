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

**A second fault has done harm: the second reader confirms what a rule had already held.** The
verifier has rules for a value without a number, an order size and a programme's figure
(`src/entities/drone/statement-check.ts`), and they work. A held claim is `uncertain`, and the
reader's vote then makes it confirmed. At 07:00 UTC that was so for 8 claims, all wrong:

- Talon, endurance "less than 24 months" (how long it took to build)
- Deluge, warhead "standard"
- Raid Hunter, engagement range "short-range"
- POINT@AIR, detection range "long-range"
- AIM-9X, 400 missiles; PAC-3 MSE, 620; Patriot, 400 twice (all order or delivery sizes)

HERO 120, range "mid-range", is a ninth, held by another rule.

## Change

All of it is stricter, which AGENTS.md principle 7 allows as a code change.

1. **Carried thing.** In `src/entities/drone/verification-identity.ts`, before the `identity.direct`
   pass: the verdict is `uncertain` under a new rule when, in the clause that holds the figure
   (`clauseAround` in `src/entities/drone/target-check.ts`), these stand in order: the system's name,
   a **carrying verb** (carries, fires, armed, equipped or fitted with, powered by, mounted on), and
   a munition, engine, sensor or carrier vehicle that the figure follows. English, Ukrainian and
   Russian. It does not apply when
   - the attribute is about that thing (warhead, payload, munition count, engine power, a sensor's
     detection range),
   - the attribute is engagement range or target altitude: an air-defence system's is its missile's,
   - the entry is itself that kind of thing (a missile, a loitering munition, an interceptor), or
   - the noun is the entry's own class word ("the K7 missile has a range of 8 km").

   The verb is needed. A trial without it held 12 confirmed claims, nearly all right ("Iron Fist
   sensors detect…"); with it, 1 of 1,353.

2. **The reader does not lift a rule about the figure itself.** In `claimGrade`
   (`src/entities/drone/claim-review.ts`) the vote does not confirm a claim held by
   `attribute_words.no_figure`, `traded_count`, `program_figure` or `sentence_tail`, or by the new
   rule in point 1, nor a measured attribute whose value has no digit and no number word. "Eight
   hours" still counts. The reader was built to settle doubt about whom a figure belongs to, and it
   supported 9 of 25 real claims that were wrong (AGENTS.md open item 7). Other held claims keep the
   vote as today: `plan` and `one_flight` hold many right ones.
3. Add the first three texts of the table to `MUTATIONS`
   (`src/shared/infra/evaluation/verifier-known-answers.ts`) as wrong cases, in three languages, with
   a right case beside each, one of them an air-defence system's engagement range. Record the baseline
   with `npm run verifier:baseline`. Test point 2 on the nine claims above.
4. Raise the verifier version, so the hourly run judges the stored claims again.

Nothing new is needed for switch, ledger or undo: these are rules in code and are reverted as code.

## First proof

The stored claims hold almost none of the errors in point 1, so they can show what the rule costs but
not what it gains. The gain is shown by the constructed cases now, and by plan 2's first searched
pages later.

1. The constructed wrong cases are held and the right ones pass.
2. `scripts/verifier-diff.ts` against the database, before merging. The script compares verifier
   states, so count point 2 by `claimGrade` before and after. Read every confirmed claim that is lost.
   Expect about 10: 1 to 3 from point 1, 9 from point 2.

**Stop:** if point 1 takes more than 5 right claims, narrow the wording once; if it still does, drop
it and keep point 2. A rule in point 2 that takes more right claims than wrong is taken off its list.

## Done when

The known-answer gate is green with the new cases, the diff's numbers are in the commit message, and
no system loses a right headline figure without that being named there. Three or four systems lose a
wrong one (Talon, Raid Hunter, POINT@AIR and perhaps HERO 120).
