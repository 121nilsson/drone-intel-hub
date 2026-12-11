import { createServerFn } from "@tanstack/react-start";
import type { ModelRouteReport } from "@/shared/contracts/model-route-report";

/** The Settings page's model routing panel. Read-only. */
export const fetchModelRouteReport = createServerFn({ method: "GET" }).handler(
  async (): Promise<ModelRouteReport> => {
    const { modelRouteReport } = await import("./model-route-loop.server");
    return await modelRouteReport();
  },
);
