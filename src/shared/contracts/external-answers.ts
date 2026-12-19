/**
 * External known answers as the Autonomy page shows them (loop `evaluation:external`): figures
 * Wikidata states that a catalogue claim also gives, kept with the post that claim quotes so the
 * known-answer probes can grade the chain on them. Client-safe: types only.
 */

export interface ExternalAnswerFigure {
  semantic: string;
  /** Canonical value and unit, as the probes expect it. */
  value: number;
  unit: string;
  /** The Wikidata property and the figure as Wikidata states it. */
  property: string;
  propertyLabel: string;
  amount: number;
  statedUnit: string;
  /** Whether Wikidata's statement cites a reference. */
  referenced: boolean;
}

export interface ExternalAnswerView {
  id: string;
  item: string;
  itemLabel: string;
  itemUrl: string;
  droneId: string;
  droneName: string;
  postId: string;
  /** The outlet the post came from, as the claim names it. */
  source: string;
  /** The name the post writes, which Wikidata and the entry both answer to. */
  name: string;
  figures: ExternalAnswerFigure[];
  addedAt: string;
}

/** What the probes made of the external answers, latest reading of each check. */
export interface ExternalProbeTally {
  checks: number;
  ok: number;
  missed: number;
  wrong: number;
  posts: number;
}

export interface ExternalAnswersStatus {
  enabled: boolean;
  /** Where the answers come from. Wikidata is the only source so far. */
  source: "Wikidata";
  /** Answers in force: one per post, each with one or more figures. */
  active: number;
  figures: number;
  /** Figures whose Wikidata statement cites a reference. */
  referenced: number;
  systems: number;
  /** Withdrawn because Wikidata stopped stating the figure or the item stopped matching. */
  superseded: number;
  /** Taken back by the owner; that item and post are not paired again. */
  rejected: number;
  byProperty: { property: string; label: string; figures: number }[];
  /** Answers in force, newest first, at most 200. */
  answers: ExternalAnswerView[];
  probes: ExternalProbeTally;
}
