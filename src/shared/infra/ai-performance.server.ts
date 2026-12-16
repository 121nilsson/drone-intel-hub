import { DAY_MS } from "@/entities/ops/ai-budget";
import type { FleetRow } from "@/entities/ops/ai-performance";
import type { PerformanceDays, PerformanceReport } from "@/shared/contracts/ai-performance";
import { getEnabledProviders, hasProviderApiKey } from "./ai-providers";
import { budgetPolicy, budgetSummary } from "./ai-budget.server";
import { accountFor, tariffFor, tariffInventory } from "./ai-tariffs.server";
import { providerPauses } from "./ai-proxy.server";
import { serverServices } from "./server-services.server";

export async function providerSummary(): Promise<FleetRow[]> {
  const [balances, models] = await Promise.all([budgetSummary(), tariffInventory()]);
  const fleet: FleetRow[] = [];
  for (const p of getEnabledProviders()) {
    const provider = p.name,
      account = accountFor(provider),
      active = hasProviderApiKey(p);
    const balance = balances.find((r) => r.provider === provider);
    const free = tariffFor(provider, "").inputSource === "free";
    if (!active && !balance && !free) continue;
    const empty = { input: null, output: null };
    const row: FleetRow = {
      provider,
      account,
      active,
      free,
      weekly: empty,
      raw: empty,
      reservePercent: 0,
      ...providerPauses(
        provider,
        models.filter((m) => m.provider === provider).map((m) => m.model),
      ),
    };
    if (balance && "error" in balance) row.error = balance.error;
    else if (balance) {
      const policy = budgetPolicy(provider)!;
      row.status = balance;
      row.weekly = policy.weekly;
      row.raw = policy.daily;
      row.reservePercent = policy.reservePercent;
    }
    fleet.push(row);
  }
  return fleet;
}
export async function aiPerformance(days: PerformanceDays): Promise<PerformanceReport> {
  const fleet = await providerSummary();
  const weeks: Record<string, string> = Object.create(null);
  for (const row of fleet)
    if (row.status && (row.weekly.input !== null || row.weekly.output !== null))
      weeks[row.account] = new Date(Date.parse(row.status.nextWeek) - 7 * DAY_MS).toISOString();
  const repo = serverServices().aiUsage;
  const asOf = Date.now();
  const start = new Date(Math.floor(asOf / DAY_MS) * DAY_MS - (days - 1) * DAY_MS);
  const history = await repo.dashboardHistory?.(start, new Date(asOf), weeks);
  return {
    days,
    asOf,
    fleet,
    available: !!history,
    traffic: history?.traffic ?? [],
    week: history?.week ?? [],
  };
}
