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

/** The groups the ledger page filters by, in the order it shows them. */
export const EVENT_CATEGORIES = [
  "Verification",
  "Second reader",
  "Corrections and rules",
  "Identity",
  "Sources and collection",
  "Models and cost",
  "Safety",
] as const;
export type EventCategory = (typeof EVENT_CATEGORIES)[number];

/** Every kind in AUTONOMY_EVENT_KINDS has one; a test fails when a new kind has none. */
export const EVENT_CATEGORY: Partial<Record<string, EventCategory>> = {
  verification_run: "Verification",
  verifier_control_run: "Verification",
  assertion_frame_check: "Verification",
  system_reviewed: "Verification",
  entailment_vote_applied: "Second reader",
  entailment_vote_unapplied: "Second reader",
  entailment_objection_applied: "Second reader",
  entailment_objection_unapplied: "Second reader",
  correction_applied: "Corrections and rules",
  correction_unapplied: "Corrections and rules",
  spec_key_mapped: "Corrections and rules",
  spec_key_unmapped: "Corrections and rules",
  spec_keys_reviewed: "Corrections and rules",
  origin_auto_applied: "Corrections and rules",
  origin_auto_unapplied: "Corrections and rules",
  rule_probation_started: "Corrections and rules",
  rule_replay_requested: "Corrections and rules",
  rule_auto_activated: "Corrections and rules",
  rule_quarantined: "Corrections and rules",
  alias_auto_applied: "Identity",
  alias_auto_unapplied: "Identity",
  merge_auto_applied: "Identity",
  merge_auto_unapplied: "Identity",
  split_auto_applied: "Identity",
  split_auto_unapplied: "Identity",
  family_class_auto_applied: "Identity",
  family_class_auto_unapplied: "Identity",
  relation_auto_applied: "Identity",
  relation_auto_unapplied: "Identity",
  candidate_auto_merged: "Identity",
  candidate_auto_promoted: "Identity",
  identity_invariants_run: "Identity",
  identity_jury_run: "Identity",
  source_reenabled: "Sources and collection",
  source_discovered: "Sources and collection",
  source_discovery_withdrawn: "Sources and collection",
  gap_searched: "Sources and collection",
  relevance_miss_recovered: "Sources and collection",
  relevance_hint_learned: "Sources and collection",
  relevance_hint_withdrawn: "Sources and collection",
  model_route_applied: "Models and cost",
  model_route_unapplied: "Models and cost",
  injection_suspected: "Safety",
};

export function eventCategory(kind: string): EventCategory | undefined {
  return EVENT_CATEGORY[kind];
}

export function eventLabel(kind: string): string {
  return EVENT_LABELS[kind] ?? kind;
}
