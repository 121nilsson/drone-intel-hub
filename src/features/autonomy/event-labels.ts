/**
 * Plain labels for the decision ledger's event kinds. Partial on purpose: a kind the contract does
 * not list yet still builds, and shows its raw kind until someone labels it.
 */
export const EVENT_LABELS: Partial<Record<string, string>> = {
  verification_run: "Verification run",
  rule_probation_started: "Rule back on probation",
  rule_replay_requested: "Posts re-analysed after quarantine",
  verifier_control_run: "Verifier controls asked",
  source_reenabled: "Source re-enabled by probe",
  source_discovered: "Source found by the system and added",
  source_discovery_withdrawn: "Discovered source withdrawn or candidate turned down",
  assertion_frame_check: "Assertion frame check",
  correction_applied: "Unit correction applied",
  correction_unapplied: "Unit correction withdrawn",
  entailment_vote_applied: "Claim confirmed by the second reader",
  entailment_vote_unapplied: "Second reader's confirmation withdrawn",
  entailment_objection_applied: "Claim contradicted by the second reader",
  entailment_objection_unapplied: "Second reader's objection withdrawn",
  alias_auto_applied: "Alias approved by the archive",
  alias_auto_unapplied: "Alias approval withdrawn",
  merge_auto_applied: "Entries merged by the archive",
  merge_auto_unapplied: "Merge withdrawn",
  split_auto_applied: "Variant split off an entry by the archive",
  split_auto_unapplied: "Split withdrawn",
  family_class_auto_applied: "Entry classed a family by the archive",
  family_class_auto_unapplied: "Family class withdrawn",
  relation_auto_applied: "Variant relation approved by the archive",
  relation_auto_unapplied: "Variant relation withdrawn",
  origin_auto_applied: "Origin filled or changed from the reports",
  origin_auto_unapplied: "Automatic origin withdrawn",
  spec_key_mapped: "Spec key mapped onto a measurement",
  spec_key_unmapped: "Spec key mapping withdrawn",
  spec_keys_reviewed: "Spec keys read by a model",
  candidate_auto_merged: "Report merged into a system",
  candidate_auto_promoted: "New system added to the catalogue",
  rule_auto_activated: "Rule activated without an analyst",
  rule_quarantined: "Rule quarantined by the circuit breaker",
  system_reviewed: "System read through its reports",
  identity_invariants_run: "Catalogue invariants checked",
  identity_jury_run: "AI brake read applied identity decisions",
  relevance_miss_recovered: "Dropped post sent back to the queue",
  relevance_hint_learned: "Relevance hint term learned from missed posts",
  relevance_hint_withdrawn: "Relevance hint term withdrawn",
  model_route_applied: "Extraction model chosen from what verifies",
  model_route_unapplied: "Extraction model route withdrawn",
  gap_searched: "Web searched for a missing figure, check or system",
  injection_suspected: "Post flagged for instruction-like text",
};

export function eventLabel(kind: string): string {
  return EVENT_LABELS[kind] ?? kind;
}
