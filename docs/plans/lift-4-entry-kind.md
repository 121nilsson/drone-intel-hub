# Plan 4: what is this entry

Part of the [lift plan](lift-plan.md). Needs the owner's yes: it gives two model readers a say in an
identity question. Until then, build it to measure only.

## Problem

1,218 of 1,530 entries have no scope, so every list and percentage mixes drones with other things. In
a random 108 entries without a figure, about 20 were neither a drone nor a counter-drone system
(F-15EX, Cessna 208B, Mk-82). Some are not systems at all: Ukrinform, LUFTWAFFE, HYDEF, Zoom, POWER,
VICTOR.

Nothing present can reach them:

- `identity:scope` needs two independent sources with a class word bound to the name
  (`SCOPE_MIN_SOURCES`); 577 entries have one post.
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
   `src/entities/drone/identity-jury.ts`:
   - `unmanned`, `counter_uas`, `other system`: entries whose scope an analyst or the two-source rule
     set. Show the reader one post only, since the entries to be judged have few.
   - `not a system`: outlets from the source list, countries, armed forces and makers, in real posts
     that name them. Known systems are the wrong cases.
   - No control may come from this loop's own answers.
4. **What it does.** `not a system` retires the entry through `withRetirement`
   (`src/entities/drone/entry-retirement.ts`), with its protections. The others set scope as
   `scope:auto` does. `identity:scope` outranks it: when the two-source rule later says otherwise, its
   answer stands.
5. **Switch, ledger, brake.** Its own switch, off to begin with; one ledger event per decision with
   the quotes and both answers; undo as for the present scope and retire events; `readLoopCap` with at
   most 3 retirements and 20 scopes a run; an analyst's restore is final.
6. **Withdraw** when a reader loses its vote on that answer, the quoted post is withdrawn, or a
   retired entry gains a claim or a relation.
7. **Order.** Entries plan 2 would search for next, then the rest by number of posts. The 235 entries
   without a post cannot be judged and are left alone.

## First proof

Both readers on the controls and on 60 unscoped entries, acting on nothing. An independent agent reads
the 60.

**Stop:** a reader's bound for calling a known system `not a system` is over 5 %, or the two agree
with quotes on fewer than 15 of the 60, or more than 3 of the agreed answers are wrong.

Expect few retirements: in 60 unprotected names most looked like products. The gain is scope.

## Shown in the UI

The entry says who set its scope and on which quotes. The Autonomy page shows each reader's score per
answer, cases and bound. The catalogue's headline share is shown for scoped entries and for all, side
by side, so that a cleaner denominator is not mistaken for more knowledge.

## Done when

The loop has acted for 7 days under its switch and fewer than 5 % of its decisions were taken back, or
the proof stopped it.
