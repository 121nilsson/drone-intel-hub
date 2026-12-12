-- A verified claim may serve as one control of each kind per entailment version, not one control in
-- all. 025 made (claim_id, entailment_version) unique, which was right while every control was an
-- altered figure; 032 added two more kinds and kept the key, so the first kind a claim was drawn
-- for used the claim up. With the catalogue's verified claims all drawn once, the hourly job found
-- "no claim to control" on 310 of 581 runs while most strata still lacked true and wrong-system
-- controls. A claim is still counted at most once in each kind's record, so no rate is made of
-- one claim read twice; the three kinds are different questions and feed different tests.
--
-- Additive and idempotent: the old constraint is dropped if present, the new unique index is
-- created if absent. Existing rows already satisfy it (they were unique on the shorter key).

alter table verifier_controls drop constraint if exists verifier_controls_claim_id_entailment_version_key;
create unique index if not exists verifier_controls_claim_version_kind_idx
  on verifier_controls (claim_id, entailment_version, kind);
