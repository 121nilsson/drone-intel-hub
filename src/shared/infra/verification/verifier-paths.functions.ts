import { createServerFn } from "@tanstack/react-start";
import { isPassPathRule } from "@/entities/drone/verifier-paths";
import type { HeldVerifierPaths, VerifierPathsStatus } from "@/shared/contracts/verifier-paths";

/** The Autonomy page's "Verifier paths" panel. Read-only. */
export const fetchVerifierPaths = createServerFn({ method: "GET" }).handler(
  async (): Promise<VerifierPathsStatus> => {
    const { verifierPathsStatus } = await import("./verifier-paths-status.server");
    return await verifierPathsStatus();
  },
);

/**
 * The owner's undo of a hold, reachable from the Ledger and the panel: the path is released and not
 * held again under the verifier version that is current now. The hourly run takes the markers off
 * at its next pass.
 */
export const undoVerifierPathHold = createServerFn({ method: "POST" })
  .validator((d: { rule: string }) => {
    if (!d || typeof d.rule !== "string" || !isPassPathRule(d.rule))
      throw new Error("rule must be one of the verifier's identity pass rules");
    return { rule: d.rule };
  })
  .handler(async ({ data }): Promise<{ released: boolean; reason: string }> => {
    const { undoPathHold } = await import("@/shared/infra/evaluation/verifier-path-brake.server");
    return await undoPathHold(data.rule);
  });

/**
 * The Briefing's line: which paths are held and whether the switch is on, from the ledger alone.
 * Light on purpose; the panel's `fetchVerifierPaths` reads the catalogue and the audit as well.
 */
export const fetchHeldVerifierPaths = createServerFn({ method: "GET" }).handler(
  async (): Promise<HeldVerifierPaths> => {
    const { heldVerifierPaths } = await import("./verifier-paths-status.server");
    return await heldVerifierPaths();
  },
);
