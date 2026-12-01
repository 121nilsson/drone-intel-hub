import { sorted } from "./admission.ts";
import type { Check, CheckedState } from "./readiness-contract.ts";

export const nanoseconds = (time: string) => `${time.slice(0, -1)}000000Z`;
const order: CheckedState[] = ["conflicting", "invalid", "unavailable", "declared", "corroborated"];

export type Result = { state: CheckedState; reasons: string[] };
export const result = (state: CheckedState, reason: string): Result => ({
  state,
  reasons: [reason],
});

export function check(
  predicate: string,
  subject: string,
  authority: Check["authority"],
  results: (Result | undefined)[],
  evidence: string[],
  requirement: Check["requirement"] = "required",
): Check {
  const values = results.map(
    (item) => item ?? result("unavailable", "requested_subject_not_observed"),
  );
  return {
    predicate,
    subject,
    authority,
    requirement,
    state: order.find((state) => values.some((value) => value.state === state)) ?? "unavailable",
    reasons: sorted(
      values.length ? values.flatMap(({ reasons }) => reasons) : ["requested_subject_not_observed"],
    ),
    evidence: sorted(evidence),
  };
}
