/**
 * Every code branch of the deterministic verifier that produces a check, named once: `<kind>.<branch>`.
 * The rule is stored on the check (`VerificationCheck.rule`) so that a verdict says which branch
 * reached it, and `ClaimVerification.decidedBy` names the one that decided the claim. Without it
 * the branch is only in the free-text `detail`, and nothing can count a path, hold it or set the
 * audit beside it.
 *
 * Closed on purpose: a new branch of a check is a new entry here, or it does not compile
 * (`check()` requires a rule), and a test fails for an entry no case can reach.
 *
 * `ai_entailment`, `cross_source` and `reference` are in `VerificationKind` but nothing produces a
 * check of those kinds, so they have no rule. A rule for one is added with its producer.
 */
export const VERIFIER_RULES = [
  // evidence_span: the quote is looked up in the post.
  "evidence_span.no_quote",
  "evidence_span.post_gone",
  "evidence_span.reference_import",
  "evidence_span.no_source_post",
  "evidence_span.found",
  "evidence_span.not_found",

  // unit_dimension: the figure's unit against the attribute's.
  "unit_dimension.conflict",
  "unit_dimension.no_unit_attribute",
  "unit_dimension.unit_unconfirmed",
  "unit_dimension.unit_missing",
  "unit_dimension.value_no_unit",
  "unit_dimension.value_not_measurement",
  "unit_dimension.mismatch",
  "unit_dimension.match",

  // bounds: the figure against what is physically plausible for the attribute.
  "bounds.unit_unevidenced",
  "bounds.no_bounds",
  "bounds.unit_mismatch",
  "bounds.no_reading",
  "bounds.within",
  "bounds.slip_corrected",
  "bounds.slip_proposed",
  "bounds.outside",

  // identity: which system the quote is about. `direct`, `anchor`, `antecedent` and `post` are the
  // four pass paths (`IdentityDiagnosis.resolutionPath`, with `anchor` for `context_anchor`); the
  // rest end uncertain or failed. From `blocked_by_other` on, the uncertain ones are listed in the
  // precedence `resolveIdentity` gives them. The two `carried` rules stand outside it: they take a
  // pass back when the sentence gives the figure to something the system carries (carried-figure.ts),
  // and so does `namesake`, when the post is about another system of the same name
  // (verification-namesake.ts).
  "identity.no_text",
  "identity.direct",
  "identity.other_named",
  "identity.both_named",
  "identity.anchor",
  "identity.antecedent",
  "identity.post",
  "identity.blocked_by_other",
  "identity.competitor_anchor",
  "identity.post_names_other",
  "identity.no_name",
  "identity.price",
  "identity.quote_not_located",
  "identity.table_columns",
  "identity.subject_shift",
  "identity.post_names_this",
  "identity.carried",
  "identity.carried_or_own",
  "identity.namesake",

  // target: the figure's clause against the target the attribute is about.
  "target.not_applicable",
  "target.names_target",
  "target.other_target",

  // value_in_quote: the quote says the value it is evidence for.
  "value_in_quote.sentence_reading",
  "value_in_quote.not_applicable",
  "value_in_quote.figure_stated",
  "value_in_quote.figure_missing",
  "value_in_quote.words_stated",
  "value_in_quote.words_missing",

  // attribute_words: the words beside the figure, read by the altitude, speed and statement checks.
  "attribute_words.not_applicable",
  "attribute_words.altitude_height",
  "attribute_words.altitude_distance",
  "attribute_words.cruise_speed",
  "attribute_words.top_speed_as_cruise",
  "attribute_words.cruise_speed_as_top",
  "attribute_words.top_speed",
  "attribute_words.program_figure",
  "attribute_words.plan",
  "attribute_words.planned_figure",
  "attribute_words.wider_platform",
  "attribute_words.cost_of_use",
  "attribute_words.deal_value",
  "attribute_words.programme_money",
  "attribute_words.number_in_name",
  "attribute_words.traded_count",
  "attribute_words.one_flight",
  "attribute_words.without_it",
  "attribute_words.speed_limit",
  "attribute_words.target_speed",
  "attribute_words.on_water",
  "attribute_words.on_land",
  "attribute_words.radius",
  "attribute_words.bare_count",
  "attribute_words.sentence_tail",
  "attribute_words.covers_whole",
  "attribute_words.class_figure",
  "attribute_words.other_end",
  "attribute_words.muzzle_velocity",
  "attribute_words.part_price",
  "attribute_words.no_figure",

  // image_text: the quote is only in what a model read from the post's images.
  "image_text.model_read",
] as const;

export type VerifierRule = (typeof VERIFIER_RULES)[number];
