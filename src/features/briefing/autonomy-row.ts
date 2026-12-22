/**
 * What the system decided on its own in the briefing's window, in plain categories. Pure: the page
 * hands it the ledger's count per event kind and gets rows back.
 *
 * Each category pairs the kinds that apply a decision with the kinds that take one back. The
 * ledger page filters by one kind, so a count links to the kind that holds most of that count.
 * A kind the ledger writes that is not listed here is left out of the row, not guessed at.
 */

export interface AutonomyCategory {
  id: string;
  label: string;
  applied: readonly string[];
  takenBack: readonly string[];
}

export const AUTONOMY_CATEGORIES: readonly AutonomyCategory[] = [
  {
    id: "systems",
    label: "Systems added",
    applied: ["candidate_auto_promoted"],
    takenBack: [],
  },
  {
    id: "aliases",
    label: "Aliases",
    applied: ["alias_auto_applied", "alias_auto_demoted"],
    takenBack: ["alias_auto_unapplied", "alias_demotion_withdrawn"],
  },
  {
    id: "merges",
    label: "Merges and splits",
    applied: ["merge_auto_applied", "split_auto_applied"],
    takenBack: ["merge_auto_unapplied", "split_auto_unapplied"],
  },
  {
    id: "families",
    label: "Families and scope",
    applied: [
      "family_class_auto_applied",
      "scope_auto_applied",
      "flight_profile_auto_applied",
      "relation_auto_applied",
      "relation_auto_demoted",
    ],
    takenBack: [
      "family_class_auto_unapplied",
      "scope_auto_unapplied",
      "flight_profile_auto_unapplied",
      "relation_auto_unapplied",
      "relation_demotion_withdrawn",
    ],
  },
  {
    id: "corrections",
    label: "Corrections",
    applied: [
      "correction_applied",
      "origin_auto_applied",
      "spec_key_mapped",
      "taxonomy_alias_applied",
      "catalog_repaired",
    ],
    takenBack: [
      "correction_unapplied",
      "origin_auto_unapplied",
      "origin_fill_recounted",
      "spec_key_unmapped",
      "taxonomy_alias_withdrawn",
    ],
  },
  {
    id: "retired",
    label: "Entries retired",
    applied: ["entry_auto_retired"],
    takenBack: ["entry_auto_restored"],
  },
];

/** A count and the ledger kind to open it on (the kind that holds most of the count). */
export interface AutonomyCell {
  count: number;
  kind: string | null;
}

export interface AutonomyRow {
  id: string;
  label: string;
  applied: AutonomyCell;
  takenBack: AutonomyCell;
}

export interface AutonomySummary {
  rows: AutonomyRow[];
  /** Every decision taken back, in the categories above. */
  takenBack: number;
  applied: number;
}

function cell(kinds: readonly string[], counts: Readonly<Record<string, number>>): AutonomyCell {
  let count = 0;
  let kind: string | null = null;
  let best = 0;
  for (const k of kinds) {
    const n = counts[k] ?? 0;
    count += n;
    if (n > best) {
      best = n;
      kind = k;
    }
  }
  return { count, kind };
}

export function summarizeAutonomy(counts: Readonly<Record<string, number>>): AutonomySummary {
  const rows = AUTONOMY_CATEGORIES.map((c) => ({
    id: c.id,
    label: c.label,
    applied: cell(c.applied, counts),
    takenBack: cell(c.takenBack, counts),
  }));
  return {
    rows,
    applied: rows.reduce((s, r) => s + r.applied.count, 0),
    takenBack: rows.reduce((s, r) => s + r.takenBack.count, 0),
  };
}
