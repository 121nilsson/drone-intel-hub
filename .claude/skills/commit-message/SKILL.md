---
name: commit-message
description: How to write a commit in drone-intel-hub - what changed, why, what was wrong before, and the numbers behind it, always in English. Use before every git commit in this repo, including merge commits, reverts and follow-up fixes, and when writing a pull request summary.
---

# Commit message

Someone reading `git log` a year from now, without the session or the diff, should learn what
changed, why it was needed and what was wrong before. The diff shows how; do not retell it.

**Always in English**, also when the session is in another language. A system name or a quoted
source text keeps its own script.

## What it contains

1. **Subject**: what is now true, as a plain statement about behaviour. Aim for 72 characters, 100
   at most. No `feat:`/`fix:` prefix; an area in front is fine ("Events: ...").
2. **What was wrong or missing before**: the concrete fault, with a real example of the input (a
   short phrase, never a whole post) and the wrong result. For a new feature, what
   could not be done without it.
3. **What changed**: the behaviour, and the choice made where there was more than one.
4. **Why this way**, when it is not obvious: the cause that was found, or what was tried and dropped.
5. **Numbers, when they exist**: before and after, how many cases, and the date or data they were
   measured on.
6. **What is left**: a known gap, or something that was not verified.

Leave out a part that has nothing to say, but never the why. Wrap the body at about 100 characters.
Prose for one change, a list when a commit fixes several separate faults. A typo or a formatting
run needs one sentence of body, not six parts.

## Numbers

- Only numbers that were measured in this work or read from a named source. Never estimate one to
  fill the space; "not measured" is a valid sentence.
- Give the denominator: "kept 1 of 88 removed claims", not "kept few" or "1 %".
- A change meant to move a number says whether it did, also when it did not.

## Examples from this repo

Says what, why and how much (`203069e`, with the lines wrapped):

```
Calls without a stated purpose may use a tenth of the day's AI allowance

Experiments used 5.1 of the 7.9 million weighted output tokens of 2026-12-22 as unlabelled calls.
The share is AI_BUDGET_<ACCOUNT>_UNLABELLED_PERCENT, checked where every call is admitted.
```

Says what but not why (`b379d94`). Nobody can tell what was wrong with the old order or what the new
one was meant to improve, and it was reverted when it turned out to move no number:

```
The reader reads leading figures nobody has read first

Never-read claims on a system's leading figures, then other never-read claims, then claims that
changed. Audited claims stay in front but take at most half of a run.
```

Its revert (`b5964fe`) has what it lacked: the measurement, the reason and the commit it reverts.

## Special cases

- **Fixes after a review**: name the faults that were fixed. "Fixes from the review" alone says
  nothing to someone who has not read the review.
- **Revert**: the commit it takes back, and what showed that it was wrong.
- **Merge into `main`**: one or two sentences on what the branch brings and why, not only "Merge
  branch ...". Merging `main` into a branch can keep git's own text.
- **Pull request**: the Summary in `.github/pull_request_template.md` answers the same questions.

## Making the commit

1. Read `git diff --staged` and write from that, not from memory. If the subject needs an "and"
   between two unrelated things, make two commits.
2. Pass the message on stdin from the Bash tool. PowerShell 5.1 breaks double quotes in `-m`.

   ```bash
   git commit -F - <<'EOF'
   Subject

   Body.

   Attribution lines the session asks for, as the last paragraph.
   EOF
   ```

   A merge or a revert commits at once with git's own text. Stop it first, then commit as above:
   `git merge --no-ff --no-commit <branch>` or `git revert --no-commit <sha>`.

3. Read it back with `git log -1` **before pushing**. A pushed commit is never amended here: that
   rewrites history on Lovable's side.

No credentials, personal data, source body text or private evidence in a message: it is pushed
and stays in history.
