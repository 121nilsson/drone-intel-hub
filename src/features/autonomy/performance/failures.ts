import type { TrafficRow } from "@/shared/contracts/ai-performance";

/**
 * Why attempts gave no usable reply, from the outcome each attempt is stored with. The provider's
 * status code and message are not stored, so a rate limit cannot be told from another refusal.
 */

export type Failure = "transport" | "http" | "timeouts" | "unusable";

export const FAILURE: Record<Failure, { label: string; what: string }> = {
  transport: {
    label: "Connection failed",
    what: "no answer came at all: the connection was refused or broke",
  },
  http: {
    label: "Refused by the provider",
    what: "an error answer, such as a rate limit; which one is not stored",
  },
  timeouts: { label: "Timed out", what: "no full reply within the time allowed" },
  unusable: {
    label: "Reply could not be used",
    what: "empty, cut off at the output limit, or not the JSON asked for",
  },
};

export interface FailureCount {
  failure: Failure;
  n: number;
  /** The model with most of them, and how many. */
  most: { name: string; n: number };
}

/** The failures of these models, the most common first. Rows without any are left out. */
export function failureCounts(models: readonly TrafficRow[]): FailureCount[] {
  return (Object.keys(FAILURE) as Failure[])
    .map((failure) => {
      const top = [...models].sort((a, b) => b[failure] - a[failure])[0];
      return {
        failure,
        n: models.reduce((n, r) => n + r[failure], 0),
        most: { name: top ? `${top.provider} / ${top.model}` : "", n: top?.[failure] ?? 0 },
      };
    })
    .filter((f) => f.n > 0)
    .sort((a, b) => b.n - a.n);
}
