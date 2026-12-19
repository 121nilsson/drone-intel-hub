-- External known answers (loop evaluation:external, src/shared/infra/evaluation/external-answers.ts):
-- a catalogue figure that Wikidata also states, stored as an approved positive fixture with
-- origin 'external'. The value and the system's name are Wikidata's; the post is one whose claim
-- quotes the figure. A withdrawal sets status 'superseded' (Wikidata stopped saying it) or
-- 'rejected' (the owner took it back, and the item and post are not paired again). Each addition
-- and withdrawal is an autonomy_events row. Idempotent.
alter table eval_corpus drop constraint if exists eval_corpus_origin_check;
alter table eval_corpus add constraint eval_corpus_origin_check
  check (origin in ('agreement', 'adjudication', 'pattern', 'analyst', 'git_import', 'external'));
create index if not exists eval_corpus_origin_idx on eval_corpus (origin, status);
