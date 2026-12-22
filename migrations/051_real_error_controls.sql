-- Controls built from the errors real claims have (src/entities/drone/real-error-controls.ts), beside
-- the kinds the second reader's vote rests on:
--   wrong_attribute  a claim's figure asked about as another measure of the same system
--   named_system     a claim asked about another system its post names (asked_drone_id)
--   one_off          a constructed sentence about one event, asked about as a specification
-- A "supported" is a false support on each. Measured only: the vote's query names its own kinds.
--
-- asked_attribute is the measure the question named, where it is not the claim's own.
--
-- Additive and idempotent: the kind check is replaced by one that also admits the new kinds.

alter table verifier_controls add column if not exists asked_attribute text;

alter table verifier_controls drop constraint if exists verifier_controls_kind_check;
alter table verifier_controls add constraint verifier_controls_kind_check
  check (kind in ('altered', 'true', 'wrong_system', 'challenger_true',
                  'wrong_attribute', 'named_system', 'one_off'));
