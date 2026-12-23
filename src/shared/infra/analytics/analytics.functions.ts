import type { Report } from "@/entities/analytics/charts";
import type { HeadlinePoint } from "@/entities/drone/headline-count";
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

const HISTORY_DAYS = 30;

/** The stored counts of confirmed headline figures, one per UTC day, oldest first. */
export const fetchHeadlineHistory = createServerFn({ method: "GET" }).handler(
  async (): Promise<HeadlinePoint[]> => {
    const { serverServices } = await import("../server-services.server");
    const { analytics } = serverServices();
    if (!analytics) return [];
    const end = Date.now();
    const samples = await analytics.samples({
      section: 0,
      start: end - HISTORY_DAYS * 86_400_000,
      end,
      resolution: "day",
      filter: "",
      metric: "",
    });
    const byDay = new Map<string, HeadlinePoint>();
    for (const { at, metrics } of samples) {
      const confirmed = metrics["headlineConfirmed"];
      const systems = metrics["headlineSystems"];
      if (confirmed === undefined || systems === undefined) continue;
      byDay.set(new Date(at).toISOString().slice(0, 10), { at, confirmed, systems });
    }
    return [...byDay.values()];
  },
);
