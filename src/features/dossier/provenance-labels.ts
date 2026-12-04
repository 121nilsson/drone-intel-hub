import type { ClaimIssue } from "@/entities/drone/types";

/** Why a claim was ruled out, as the analyst reads it on the tag. */
export const ISSUE_LABEL: Record<ClaimIssue, string> = {
  value: "the figure is wrong",
  unit: "the unit or parse is wrong",
  system: "it is about another system",
  attribute: "it belongs to another attribute",
};

/** The same reasons as the buttons that pick them. */
export const ISSUE_BUTTON: Record<ClaimIssue, string> = {
  value: "Wrong figure",
  unit: "Wrong unit or parse",
  system: "About another system",
  attribute: "About another attribute",
};
