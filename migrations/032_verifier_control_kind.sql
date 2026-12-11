-- Verifier controls get a kind. Until now every control was an altered-figure claim (a verified
-- claim shown with a figure its post does not contain; a "supported" is a false support). Two kinds
-- join it, asked through the same question builder:
--   true          a verified claim shown unaltered; a "contradicted" is a false objection
--   wrong_system  a verified claim asked about another system the post does not name; a "supported"
--                 is a false support of the identity kind (asked_drone_id says which system)
--
-- Additive and idempotent: existing rows are the altered-figure kind. A claim keeps at most one
-- control per entailment version, whatever its kind (the unique key from 025 is unchanged).

alter table verifier_controls add column if not exists kind text not null default 'altered';
alter table verifier_controls add column if not exists asked_drone_id text;

alter table verifier_controls drop constraint if exists verifier_controls_kind_check;
alter table verifier_controls add constraint verifier_controls_kind_check
  check (kind in ('altered', 'true', 'wrong_system'));
