# Plan 4: what is this entry

Part of the [lift plan](lift-plan.md). It gives two model readers a say in an
identity question; the owner said yes on 2026-12-25.

**Status 2026-12-25:** built. The first proof passed:

- Controls with a report, by Wikidata's class: 40 names unmanned, 25 counter-UAS, 36 other, 45 that
  are no system.
- 206 control questions to each reader. Neither gave a wrong `unmanned` or `other` in 31 to 54
  answers each (bounds 5.4 to 9.2 %). `counter_uas` had 2 wrong of 47 and 1 of 42. Both called a known
  system "not a system" 3 times of 147 (bound 5.2 %), all where a post used a common word spelled like
  the name ("a dedicated grant program" for the GrANT). A post must now name the entry (`namesEntry`),
  for controls and entries alike.
- 60 open entries: the readers agreed with quotes on 40. An independent agent read the same 40 without
  seeing the answers and gave the same answer on all 40. None of the 40 was "not a system", so how
  well that answer does on real entries is not known.

The review found that the trial had shown the newest reports with the same _name_, also about another
thing ("BLADE, the robotics company"). Only reports filed under the entry are shown now: 1,026 of the
1,295 open entries have one that names them (2026-12-25), and the other 269 are left alone.

Votes are earned again in operation. What is left is the 7 days under the switch.

**First four runs, 2026-12-25:** 194 questions. Votes for `counter_uas` and `not a system`, none yet for
`unmanned` (1 wrong of 44 and 2 of 38) and `other` (3 of 48 and 1 of 40). Every wrong answer in a replay
came from two names: Geran-5, which reports call a small cruise missile, and JLENS. Both stay, since a
name is never taken out for what a reader answered; a reader without a vote is asked on to 100 answers.
Two decisions, both right: Ukrinform retired, Gobi set to `counter_uas`. 24 agreed answers wait for votes.

Not built: showing how often a reader agrees with the scopes already stored (point 3).

## Problem

1,218 of 1,530 entries have no scope, so every list and percentage mixes drones with other things. In
a random 108 entries without a figure, about 20 were neither a drone nor a counter-drone system
(F-15EX, Cessna 208B, Mk-82). Some are not systems at all: Ukrinform, LUFTWAFFE, HYDEF, POWER.

What exists reaches few of them:

- `identity:scope` needs two independent sources with a class word bound to the name
  (`SCOPE_MIN_SOURCES`); 577 entries have one post. Plan 2's provider also starts the search for a
  second source (about 415 entries wait for one), so measure again after it has run.
- `identity:retire` reads the name only and has retired one entry ever.
- `identity:review` skips an entry without claims (`nextReviewTarget`), which is 638 of them.

## Change

A loop, `identity:kind`, on the pattern of the duplicate jury
(`src/shared/infra/identity/duplicate-jury.server.ts`).

1. **Question.** For one entry and up to three posts that name it: `unmanned`, `counter_uas`, `other
system`, `not a system` or `cannot tell`, with a verbatim quote. Post text through `untrusted()`.
   The quote must be in the post and name the entry, or the answer is `cannot tell`.
2. **Two readers from different model families.** Both must agree. Neither is the extractor.
3. **Votes are earned per answer on controls**, with the constants of
   `src/entities/drone/identity-jury.ts` (at least 20 controls, bound under 10 %, which takes about 29
   without an error).
   - The answers come from outside. The stored scopes cannot be used: 315 of 316 are the catalogue's
     own verdicts, and AGENTS.md principle 7 forbids filling the answers from those. How often a
     reader agrees with them is shown and gives no vote.
   - `unmanned`, `counter_uas`, `other system`: the class of the matching Wikidata item
     (`src/shared/infra/evaluation/external-answers.ts` matches names and reads classes), for entries
     with a post. 149 entries have a Wikipedia or Wikidata reference, 56 of them with posts. Show the
     reader one post only, since the entries to be judged have few.
   - `not a system`: outlets from the source list, countries, armed forces and makers, in real posts
     that name them. The known systems above are its wrong cases.
   - An answer with too few controls gets no vote, and the loop does not act on it. That is likely for
     `counter_uas`.
4. **What it does.** `not a system` retires the entry through `withRetirement`
   (`src/entities/drone/entry-retirement.ts`), with its protections. The others set the scope.
5. **Its decisions carry their own mark**, or two present loops undo them:
   - `identity:retire` restores, the next night, any automatic retirement whose name passes the name
     rules, which is every one made here (`src/shared/infra/identity/retire-promotion.server.ts`). Give
     `EntryRetiredAuto` a rule value of its own that this step leaves alone.
   - `identity:scope` checks every `scopeAuto` again within a week and withdraws one that two sources
     do not settle, which is why the entry came here. Mark the basis, and let that loop replace such a
     scope only when two sources settle a different one.
6. **Switch, ledger, brake.** Its own switch, off to begin with; one ledger event per decision with
   the quotes and both answers; undo as for the present scope and retire events; `readLoopCap` with at
   most 3 retirements and 20 scopes a run; an analyst's restore is final.
7. **Withdraw** when a reader loses its vote on that answer, the quoted post is withdrawn, or a
   retired entry gains a claim or a relation.
8. **Order.** Entries plan 2 would search for next, then the rest by number of posts. The 235 entries
   without a post cannot be judged and are left alone.

## First proof

First count the controls each answer gets from Wikidata; under 29 for an answer, leave that answer
out. Then both readers on the controls and on 60 unscoped entries, acting on nothing. An independent
agent reads the 60.

**Stop:** no scope answer has 29 controls; a reader's bound for calling a known system `not a system`
is over 10 %; the two agree with quotes on fewer than 15 of the 60; or more than 3 of the agreed
answers are wrong.

Expect few retirements: in 60 unprotected names most looked like products. The gain is scope.

## Shown in the UI

The entry says who set its scope and on which quotes. The Autonomy page shows each reader's score per
answer, cases and bound. The catalogue's headline share is shown for scoped entries and for all, side
by side, so that a cleaner denominator is not mistaken for more knowledge.

## Done when

The loop has acted for 7 days under its switch and fewer than 5 % of its decisions were taken back, or
the proof stopped it.
