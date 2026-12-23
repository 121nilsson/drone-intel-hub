import type { SandboxResult } from "@/shared/infra/evaluation/sandbox";

const DIMENSIONS = [
  { id: "spec", label: "Figures" },
  { id: "name", label: "System names" },
  { id: "matchId", label: "Catalogue links" },
] as const;

export interface RuleEffect {
  id: (typeof DIMENSIONS)[number]["id"];
  label: string;
  right: { before: number; after: number };
  wrong: { before: number; after: number };
}

/**
 * What a rule did in its last sandbox run: right and wrong readings without and with it, for the
 * kinds of reading it changed. Empty when it changed no count. A miss is the other side of a right
 * one, so it is not repeated.
 */
export const ruleEffect = (r: Pick<SandboxResult, "before" | "after">): RuleEffect[] =>
  DIMENSIONS.map(({ id, label }) => ({
    id,
    label,
    right: { before: r.before[id].tp, after: r.after[id].tp },
    wrong: { before: r.before[id].fp, after: r.after[id].fp },
  })).filter((e) => e.right.before !== e.right.after || e.wrong.before !== e.wrong.after);
