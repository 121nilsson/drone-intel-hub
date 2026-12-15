import { modelFactors, resetMinute } from "@/entities/ops/ai-metering";
import type { AccountWindow, ModelTariff } from "@/shared/contracts/ai-attempts";
import {
  getEnabledProviders,
  getProviderModel,
  getProviderVisionModel,
  getTranslationModel,
  getTranslationProviders,
} from "./ai-providers";

export function accountFor(provider: string) {
  const id = process.env[`${provider.toUpperCase()}_BUDGET_ACCOUNT`]?.trim();
  return id && /^\w+$/.test(id) ? id.toLowerCase() : provider;
}

export function accountWindow(account: string): AccountWindow {
  const prefix = `AI_BUDGET_${account.toUpperCase()}_`;
  const quota = (direction: string) => {
    const n = Number(process.env[prefix + "WEEKLY_" + direction + "_TOKENS"]);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  };
  return {
    account,
    resetMinute: resetMinute(process.env[prefix + "RESET_UTC"]),
    input: quota("INPUT"),
    output: quota("OUTPUT"),
  };
}

export function tariffFor(provider: string, model: string) {
  const account = accountFor(provider);
  const free =
    process.env[`AI_BUDGET_${account.toUpperCase()}_TYPE`]?.trim().toLowerCase() === "free";
  let entry: unknown;
  try {
    const map = JSON.parse(process.env[`${provider.toUpperCase()}_MODEL_MULTIPLIERS`] || "{}");
    if (map && typeof map === "object" && !Array.isArray(map) && Object.hasOwn(map, model))
      entry = map[model];
  } catch {
    // Invalid settings must not change provider requests. Show the effective default.
  }
  return { account, ...modelFactors(entry, free) };
}

export async function tariffInventory(): Promise<ModelTariff[]> {
  const [{ readerOptions }, { challengerOptions }, { juryReaders }] = await Promise.all([
    import("./verification/entailment.server"),
    import("./verification/challenger.server"),
    import("./identity/jury.server"),
  ]);
  const rows = new Map<string, ModelTariff>();
  const add = (provider: string, model: string | undefined, role: string) => {
    if (!model) return;
    const key = provider + "\n" + model;
    const row = rows.get(key) ?? {
      provider,
      model,
      roles: [] as string[],
      ...tariffFor(provider, model),
    };
    if (!row.roles.includes(role)) row.roles.push(role);
    rows.set(key, row);
  };
  const chain = getTranslationProviders();
  for (const p of getEnabledProviders()) {
    add(p.name, getProviderModel(p, "tier1"), "Tier 1");
    add(p.name, getProviderModel(p, "tier2"), "Tier 2");
    add(p.name, getTranslationModel(p, chain), "Translation");
    add(p.name, getProviderVisionModel(p), "Vision");
    add(p.name, process.env[`VERIFIER_${p.name.toUpperCase()}_MODEL`]?.trim(), "Verifier override");
  }
  for (const r of readerOptions()) add(r.provider, r.model, "Verifier");
  for (const r of challengerOptions()) add(r.provider, r.model, "Challenger");
  for (const r of juryReaders() ?? []) add(r.provider, r.model, "Jury");
  return [...rows.values()];
}
