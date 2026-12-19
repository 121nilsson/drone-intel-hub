import { ANALYST_SOURCE } from "./claim-review";
import type { Drone, SpecClaim } from "./types";
import { effectiveVerdict } from "./verification-check";
import { stateWithoutHolds } from "./verification-held";

export interface VerificationCoverage {
  total: number;
  /** Analyst-entered claims, which carry no machine verdict by design. */
  analyst: number;
  unverified: number;
  verified: number;
  uncertain: number;
  rejected: number;
  /** Non-analyst claims carrying any verification record, over non-analyst claims. */
  checked: number;
}

const isAnalystClaim = (c: SpecClaim) =>
  c.source === ANALYST_SOURCE || c.extractionEngine === "analyst";

/** Coverage across the catalogue, for the Autonomy page. */
export function verificationCoverage(
  drones: readonly Drone[],
  isAnalyst: (claim: SpecClaim) => boolean = isAnalystClaim,
): VerificationCoverage {
  const out: VerificationCoverage = {
    total: 0,
    analyst: 0,
    unverified: 0,
    verified: 0,
    uncertain: 0,
    rejected: 0,
    checked: 0,
  };
  for (const drone of drones)
    for (const spec of drone.specs)
      for (const claim of spec.claims) {
        out.total++;
        if (isAnalyst(claim)) {
          out.analyst++;
          continue;
        }
        if (!claim.verification) {
          out.unverified++;
          continue;
        }
        out.checked++;
        out[claim.verification.state]++;
      }
  return out;
}

export interface PromptVerificationRow {
  promptVersion: string | "unknown";
  verified: number;
  uncertain: number;
  rejected: number;
  unverified: number;
  total: number;
}

/**
 * Machine claims counted by the prompt that produced them, so a prompt change can be judged by
 * what the verifier later said about its claims. A claim without lineage is "unknown", not zero.
 * A held verifier path moves every claim on it to uncertain, which is the verifier's ruling on its
 * own path and not something the prompt did, so the state is read without holds.
 */
export function verificationByPromptVersion(drones: readonly Drone[]): PromptVerificationRow[] {
  const rows = new Map<string, PromptVerificationRow>();
  for (const drone of drones)
    for (const spec of drone.specs)
      for (const claim of spec.claims) {
        if (isAnalystClaim(claim)) continue;
        const promptVersion = claim.lineage?.promptVersion ?? "unknown";
        let row = rows.get(promptVersion);
        if (!row) {
          row = { promptVersion, verified: 0, uncertain: 0, rejected: 0, unverified: 0, total: 0 };
          rows.set(promptVersion, row);
        }
        row.total++;
        if (!claim.verification) row.unverified++;
        else row[stateWithoutHolds(claim.verification)]++;
      }
  return [...rows.values()].sort((a, b) =>
    a.promptVersion === "unknown"
      ? 1
      : b.promptVersion === "unknown"
        ? -1
        : a.promptVersion.localeCompare(b.promptVersion),
  );
}

/** Claims a reader should look at first: rejected, then uncertain. */
export function verificationExceptions(drones: readonly Drone[]) {
  return drones.flatMap((drone) =>
    drone.specs.flatMap((spec) =>
      spec.claims.flatMap((claim) => {
        const v = claim.verification;
        if (!v || v.state === "verified") return [];
        return [
          {
            droneId: drone.id,
            droneName: drone.name,
            specKey: spec.key,
            specLabel: spec.label,
            claim,
            verification: v,
            /** The failed or uncertain check that matters most. */
            check:
              v.checks.find((c) => c.verdict === "fail") ??
              v.checks.find((c) => effectiveVerdict(c) === "uncertain" && c.applicable),
          },
        ];
      }),
    ),
  );
}
