import { getEnabledProviders } from "./ai-providers";
import type { ProviderBudget } from "@/shared/contracts/ai-budget";
import type { BudgetPolicy } from "@/entities/ops/ai-budget";
import { resetMinute } from "@/entities/ops/ai-metering";
import { accountFor, tariffFor } from "./ai-tariffs.server";

export function budgetPolicy(provider: string): BudgetPolicy | null {
  const account = accountFor(provider);
  const prefix = "AI_BUDGET_" + account.toUpperCase() + "_";
  const name = provider.toUpperCase();
  function limit(key: string) {
    const text = process.env[key]?.trim();
    if (!text) return null;
    const n = Number(text);
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(n)) throw new Error("Invalid " + key);
    return n;
  }
  const daily = {
    input: limit(name + "_DAILY_INPUT_TOKENS"),
    output: limit(name + "_DAILY_OUTPUT_TOKENS"),
  };
  const type = process.env[prefix + "TYPE"]?.trim().toLowerCase();
  if (type && type !== "quota" && type !== "free") throw new Error("Invalid " + prefix + "TYPE");
  const free = type === "free";
  const weekly = {
    input: free ? null : limit(prefix + "WEEKLY_INPUT_TOKENS"),
    output: free ? null : limit(prefix + "WEEKLY_OUTPUT_TOKENS"),
  };
  const dailyOutput = free ? null : limit(prefix + "DAILY_OUTPUT_TOKENS");
  if (dailyOutput !== null && weekly.output === null)
    throw new Error(prefix + "DAILY_OUTPUT_TOKENS needs a weekly output quota");
  const mapping = process.env[name + "_BUDGET_ACCOUNT"]?.trim();
  if (mapping && !/^\w+$/.test(mapping)) throw new Error("Invalid " + name + "_BUDGET_ACCOUNT");
  if ((mapping || type === "quota") && !free && weekly.input === null && weekly.output === null)
    throw new Error("Missing weekly quota for " + prefix);
  if ([daily.input, daily.output, weekly.input, weekly.output].every((v) => v === null))
    return null;
  const reset = process.env[prefix + "RESET_UTC"]?.trim();
  if (reset && !/^(MON|TUE|WED|THU|FRI|SAT|SUN)@([01]\d|2[0-3]):[0-5]\d$/i.test(reset))
    throw new Error("Invalid " + prefix + "RESET_UTC");
  function percent(key: string, fallback: number) {
    const n = Number(process.env[prefix + key]?.trim() || fallback);
    if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error("Invalid " + prefix + key);
    return n;
  }
  return {
    provider,
    account,
    daily,
    weekly,
    dailyOutput,
    reservePercent: percent("RESERVE_PERCENT", 5),
    unlabelledPercent: percent("UNLABELLED_PERCENT", 10),
    resetMinute: resetMinute(reset),
  };
}
export async function budgetSummary(): Promise<ProviderBudget[]> {
  const { serverServices } = await import("./server-services.server");
  const store = serverServices().aiUsage.budget;
  const rows: ProviderBudget[] = [];
  for (const { name } of getEnabledProviders()) {
    let policy;
    try {
      policy = budgetPolicy(name);
    } catch {
      rows.push({
        account: accountFor(name),
        provider: name,
        error: "Invalid budget configuration",
      });
      continue;
    }
    if (!policy) continue;
    try {
      if (!store) throw new Error();
      rows.push(await store.status(policy));
    } catch {
      rows.push({ account: policy.account, provider: name, error: "Budget storage unavailable" });
    }
  }
  return rows;
}

/** Server-only operator action. Signed deltas in weighted units, applied at database time. */
export async function correctBudget(
  provider: string,
  correction: import("@/shared/contracts/ai-budget").BudgetCorrection,
) {
  const policy = budgetPolicy(provider);
  const { serverServices } = await import("./server-services.server");
  const store = serverServices().aiUsage.budget;
  if (!policy || !store) throw new Error("No configured budget store for provider");
  return store.correct(policy, correction);
}

/** Eligibility affects automatic preference only. Ordinary fallback stays in configured order. */
export function automaticCandidate(pair: { provider: string; model: string }) {
  try {
    const policy = budgetPolicy(pair.provider);
    if (!policy || (policy.weekly.input === null && policy.weekly.output === null)) return true;
    const tariff = tariffFor(pair.provider, pair.model);
    return tariff.inputSource === "configured" && tariff.outputSource === "configured";
  } catch {
    return false;
  }
}
