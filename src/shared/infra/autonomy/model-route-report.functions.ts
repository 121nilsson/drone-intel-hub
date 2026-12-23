import { createServerFn } from "@tanstack/react-start";
import type { ModelRouteReport } from "@/shared/contracts/model-route-report";

/** The AI performance page's model choice panel. Read-only. */
export const fetchModelRouteReport = createServerFn({ method: "GET" }).handler(
  async (): Promise<ModelRouteReport> => {
    const { modelRouteReport } = await import("./model-route-loop.server");
    return await modelRouteReport();
  },
);
