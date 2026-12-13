import { createServerFn } from "@tanstack/react-start";
import type { OpsStatus } from "@/shared/contracts/ops-report";

/** The thin entry the /health route calls; the work is in health.server.ts. */
export async function healthResponse(): Promise<Response> {
  const { serveHealth } = await import("./health.server");
  return await serveHealth();
}

/** The Operations page's "Backups and health" panel. Read-only. */
export const fetchOpsStatus = createServerFn({ method: "GET" }).handler(
  async (): Promise<OpsStatus> => {
    const { opsStatus } = await import("./ops-status.server");
    return await opsStatus();
  },
);
