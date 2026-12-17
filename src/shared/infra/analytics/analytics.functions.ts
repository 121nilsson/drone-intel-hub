import type { Report } from "@/entities/analytics/charts";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
const schema = z
  .object({
    section: z.number().int().min(0).max(10),
    start: z.number().int().min(0),
    end: z.number().int().positive(),
    filter: z.string().max(120),
    metric: z.string().max(32),
    resolution: z.enum(["hour", "day", "week", "month"]),
  })
  .refine((q) => q.end > q.start && q.end <= Date.now() + 86400000);
export const fetchAnalytics = createServerFn({ method: "GET" })
  .validator((data: unknown) => schema.parse(data))
  .handler(async ({ data }): Promise<Report> => {
    const { analyticsReport } = await import("./report.server");
    return analyticsReport(data);
  });
