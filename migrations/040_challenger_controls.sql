-- The challenger's true controls (src/entities/drone/challenger.ts): a verified claim as it is,
-- shown to the challenger model; a "contradicted" is a false objection. Stored beside the second
-- reader's controls under their own kind, so neither reader's record counts the other's answers,
-- and a claim may serve once as each (the unique key from 037 is per kind).
--
-- Additive and idempotent: the kind check is replaced by one that also admits the new kind.

alter table verifier_controls drop constraint if exists verifier_controls_kind_check;
alter table verifier_controls add constraint verifier_controls_kind_check
  check (kind in ('altered', 'true', 'wrong_system', 'challenger_true'));
