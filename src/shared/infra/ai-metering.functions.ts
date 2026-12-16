import type { PerformanceDays, PerformanceReport } from "@/shared/contracts/ai-performance";
import { createServerFn } from "@tanstack/react-start";
import type { AttemptWindow, AttemptReport, ModelTariff } from "@/shared/contracts/ai-attempts";

export const fetchModelTariffs = createServerFn({ method: "GET" }).handler(
  async (): Promise<ModelTariff[]> => {
    const { tariffInventory } = await import("./ai-tariffs.server");
    const { budgetPolicy } = await import("./ai-budget.server");
    return (await tariffInventory()).map((row) => {
      try {
        budgetPolicy(row.provider);
        return row;
      } catch {
        return { ...row, budgetInvalid: true };
      }
    });
  },
);

export const fetchAttemptReport = createServerFn({ method: "GET" })
  .validator((window: AttemptWindow) => {
    if (!["today", "week", "30d"].includes(window)) throw new Error("Invalid period");
    return window;
  })
  .handler(async ({ data }): Promise<AttemptReport> => {
    const { serverServices } = await import("./server-services.server");
    const { accountFor, accountWindow } = await import("./ai-tariffs.server");
    const { getEnabledProviders } = await import("./ai-providers");
    const accounts = [...new Set(getEnabledProviders().map((p) => accountFor(p.name)))].map(
      accountWindow,
    );
    const repo = serverServices().aiUsage;
    if (!repo.performance) return { available: false, rows: [], accounts };
    return { available: true, rows: await repo.performance(data, accounts), accounts };
  });
export const fetchBudgetSummary = createServerFn({ method: "GET" }).handler(async () => {
  const { providerSummary } = await import("./ai-performance.server");
  return providerSummary();
});
export const fetchAiPerformance = createServerFn({ method: "GET" })
  .validator((days: PerformanceDays) => {
    if (![7, 14, 30].includes(days)) throw new Error("Invalid history window");
    return days;
  })
  .handler(async ({ data }): Promise<PerformanceReport> => {
    const { aiPerformance } = await import("./ai-performance.server");
    return aiPerformance(data);
  });
