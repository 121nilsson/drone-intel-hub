import { createServerFn } from "@tanstack/react-start";
import type { Deployment } from "@/shared/contracts/deployment";

/** The Settings page's version panel. Read-only. */
export const fetchDeployment = createServerFn({ method: "GET" }).handler(
  async (): Promise<Deployment> => {
    const { readDeployment } = await import("./deployment.server");
    return readDeployment();
  },
);
