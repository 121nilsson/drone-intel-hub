import { LOOP_SHARES, loopShare, shareOf, type LoopId } from "@/entities/ops/loop-shares";
import type { OutputBudget } from "@/shared/contracts/ai-budget";
import { budgetPolicy } from "./ai-budget.server";
import { getAvailableProviders } from "./ai-providers";
import { serverServices } from "./server-services.server";

/**
 * What each AI loop may still write today. With a provider account that has a weekly output quota,
 * a loop has its share of that account's day (entities/ops/loop-shares.ts), and the share is
 * enforced where each call is admitted; a loop asks here to stop with a clear reason instead of
 * being refused call by call. Without such an account the loops below keep a ceiling of their own,
 * in raw tokens over every provider (`ai_token_usage`, UTC day). Input has no ceiling.
 */

/** A reasoning model's thinking counts as output, so a call is budgeted at this before it runs. */
export const OUTPUT_RESERVE = 2500;

interface RawCeiling {
  env: string;
  fallback: number;
  /** The purposes of `ai_token_usage` it counts. */
  counted: readonly string[];
}

/** One count for the second reader, its judges and the system review: they share the readers. */
const READERS: RawCeiling = {
  env: "VERIFIER_DAILY_OUTPUT_TOKENS",
  fallback: 800_000,
  counted: ["verifier", "challenger", "controls", "identity", "jury", "relevance", "figure_kind"],
};

const RAW = {
  readers: READERS,
  identity: READERS,
  images: {
    env: "IMAGE_READ_DAILY_OUTPUT_TOKENS",
    fallback: 200_000,
    counted: loopShare("images").purposes,
  },
  incidents: {
    env: "INCIDENT_DAILY_OUTPUT_TOKENS",
    fallback: 150_000,
    counted: loopShare("incidents").purposes,
  },
  incidents_archive: {
    env: "INCIDENT_BACKFILL_DAILY_OUTPUT_TOKENS",
    fallback: 500_000,
    counted: loopShare("incidents_archive").purposes,
  },
  briefs: { env: "BRIEF_DAILY_OUTPUT_TOKENS", fallback: 600_000, counted: ["dossier_brief"] },
  probes: {
    env: "PROBE_DAILY_OUTPUT_TOKENS",
    fallback: 80_000,
    counted: loopShare("probes").purposes,
  },
} satisfies Partial<Record<LoopId, RawCeiling>>;

/** The loops that have a ceiling with or without a quota account. */
export type CappedLoop = keyof typeof RAW;

const isCapped = (id: LoopId): id is CappedLoop => id in RAW;

/**
 * A positive whole number from the environment, else the default. A blank or misspelt value must
 * not become 0, which blocks every run, or NaN, which no comparison ever exceeds.
 */
function positiveFromEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw.replace(/_/g, ""));
  if (Number.isFinite(n) && n > 0) return Math.floor(n);
  console.warn(`[loop-budget] ${name}=${raw} is not a positive number; using ${fallback}`);
  return fallback;
}

/** The account whose day is shared out: that of the first provider with a weekly output quota. */
function quotaAccount() {
  for (const { name } of getAvailableProviders()) {
    try {
      const policy = budgetPolicy(name);
      if (policy && policy.weekly.output !== null) return policy;
    } catch {
      // A misconfigured account refuses its own calls, and the AI performance page says so.
    }
  }
  return undefined;
}

/** Every loop's share of the quota account's day; undefined without such an account. */
async function shares(): Promise<Record<LoopId, OutputBudget> | undefined> {
  const policy = quotaAccount();
  if (!policy) return undefined;
  const today = await serverServices().aiUsage.budget?.outputToday(policy);
  if (!today || today.allowance === null) return undefined;
  const { allowance, used, reserve, nextDay } = today;
  return Object.fromEntries(
    LOOP_SHARES.map(({ id, purposes, percent }) => {
      const most = Math.max(...purposes.map((p) => reserve[p] ?? 0));
      return [
        id,
        {
          used: Math.round(purposes.reduce((n, p) => n + (used[p] ?? 0), 0)),
          ceiling: shareOf(allowance, percent),
          kind: "share",
          ...(most ? { reserve: Math.ceil(most) } : {}),
          percent,
          resets: nextDay,
        } satisfies OutputBudget,
      ];
    }),
  ) as Record<LoopId, OutputBudget>;
}

async function rawBudget(id: CappedLoop): Promise<OutputBudget> {
  const { env, fallback, counted } = RAW[id];
  const { output } = await serverServices().verification.usedToday(counted);
  return { used: output, ceiling: positiveFromEnv(env, fallback), kind: "raw" };
}

export async function outputBudget(id: CappedLoop): Promise<OutputBudget> {
  return (await shares())?.[id] ?? (await rawBudget(id));
}

/**
 * Every loop that has a ceiling now, in the table's order, for the Operations page. Without a
 * quota account the system review is left out: it is counted with the readers.
 */
export async function outputBudgets(): Promise<{ id: LoopId; budget: OutputBudget }[]> {
  const shared = await shares();
  if (shared) return LOOP_SHARES.map(({ id }) => ({ id, budget: shared[id] }));
  return await Promise.all(
    LOOP_SHARES.map((l) => l.id)
      .filter(isCapped)
      .filter((id) => id !== "identity")
      .map(async (id) => ({ id, budget: await rawBudget(id) })),
  );
}

/**
 * Whether the loop's next call goes over `part` of the ceiling. A share is weighted, so what its
 * calls set aside at admission decides; `reserve`, in raw tokens, stands in before the first.
 */
export const isSpent = (b: OutputBudget, reserve = OUTPUT_RESERVE, part = 1) =>
  b.used + (b.reserve ?? reserve) > b.ceiling * part;

/**
 * Why the loop must not start another call now; undefined while it may. `others` is for a loop
 * that can read with a provider outside the quota account: its spent share stops nothing here,
 * because admission refuses that account's calls and the other providers go on.
 */
export async function outputStop(
  id: CappedLoop,
  opts: { reserve?: number; part?: number; others?: boolean } = {},
): Promise<string | undefined> {
  const b = await outputBudget(id);
  if ((opts.others && b.kind === "share") || !isSpent(b, opts.reserve, opts.part)) return undefined;
  return b.kind === "share"
    ? `daily output share used (${b.used} of ${b.ceiling} weighted tokens, again at ${b.resets})`
    : `daily token ceiling reached (${b.used} of ${b.ceiling} output tokens today)`;
}
