-- The rule of the verifier check that decided the claim's verdict when it was drawn
-- (ClaimVerification.decidedBy), kept beside verifier_version so that an audit answer can be set
-- against one rule of the verifier. Null for a row drawn before deterministic-28, and for a claim
-- whose stored verdict carries no rule. Written at draw; nothing that learns reads it.
alter table verification_audit add column if not exists verifier_rule text;
