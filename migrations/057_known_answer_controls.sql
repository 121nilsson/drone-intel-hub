-- A control kind for the known answers (src/entities/drone/known-answers.ts): figures of the git
-- corpus and Wikidata's, asked of the second reader as they are. A "contradicted" is a false objection.
-- They decide whether a reader's "contradicted" may hold a value the deterministic checks verified.
--
-- claim_id is no claim here: it is the answer's own id and the reader's model family, so each family
-- is asked an answer once. drone_id holds the system's name as the answer gives it.
--
-- Additive and idempotent: the kind check is replaced by one that also admits the new kind.

alter table verifier_controls drop constraint if exists verifier_controls_kind_check;
alter table verifier_controls add constraint verifier_controls_kind_check
  check (kind in ('altered', 'true', 'wrong_system', 'challenger_true',
                  'wrong_attribute', 'named_system', 'one_off', 'known_answer'));
