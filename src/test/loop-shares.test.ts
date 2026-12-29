import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOOP_SHARES, loopOf, loopShare, shareOf, type LoopId } from "@/entities/ops/loop-shares";
import type { BudgetRepo, OutputToday } from "@/shared/contracts/ai-budget";
import { AI_PURPOSES, UNLABELLED } from "@/shared/contracts/ai-usage-repo";
import { outputBudget, outputBudgets, outputStop } from "@/shared/infra/loop-budget.server";
import { setServerServices } from "@/shared/infra/server-services.server";

describe("the shares", () => {
  it("divide the whole day", () => {
    expect(LOOP_SHARES.reduce((n, l) => n + l.percent, 0)).toBe(100);
  });

  it("give every purpose one loop, so a new purpose cannot spend outside them", () => {
    const listed = LOOP_SHARES.flatMap((l) => l.purposes as readonly string[]);
    expect([...listed].sort()).toEqual([...AI_PURPOSES].sort());
    expect(loopOf(UNLABELLED)).toBeUndefined();
  });
});

const NEXT = "2026-12-23T21:55:00.000Z";
let today: OutputToday;
const usedToday = vi.fn(async (_purposes: readonly string[]) => ({ input: 9e9, output: 100 }));

beforeEach(() => {
  today = { allowance: 8_000_000, used: {}, reserve: {}, nextDay: NEXT };
  usedToday.mockClear();
  vi.stubEnv("AI_SKIP_PROVIDERS", "");
  vi.stubEnv("DEEPRELAY_API_KEY", "test-only");
  vi.stubEnv("DEEPRELAY_BUDGET_ACCOUNT", "sample");
  vi.stubEnv("AI_BUDGET_SAMPLE_TYPE", "");
  vi.stubEnv("AI_BUDGET_SAMPLE_WEEKLY_OUTPUT_TOKENS", "62500000");
  setServerServices({
    aiUsage: { budget: { outputToday: async () => today } as unknown as BudgetRepo },
    verification: { usedToday },
  } as never);
});
afterEach(() => {
  vi.unstubAllEnvs();
  setServerServices(null);
});

/** A loop's share of the day above, so that a changed percentage changes no test. */
const ceilingOf = (id: LoopId) => shareOf(8_000_000, loopShare(id).percent);

describe("with an account that has a weekly output quota", () => {
  it("counts a loop's purposes against its share of the account's day", async () => {
    today.used = { incident_read: 1000.4, incident_backfill: 5000, entailment: 7 };
    expect(await outputBudget("incidents")).toEqual({
      used: 1000,
      ceiling: 400_000,
      kind: "share",
      percent: 5,
      resets: NEXT,
    });
    const all = await outputBudgets();
    expect(all.map((l) => l.id)).toEqual(LOOP_SHARES.map((l) => l.id));
    expect(all.reduce((n, l) => n + l.budget.ceiling, 0)).toBe(8_000_000);
    expect(usedToday).not.toHaveBeenCalled();
  });

  it("stops a loop at its own share and no other", async () => {
    today.used = { incident_backfill: ceilingOf("incidents_archive") };
    expect(await outputStop("incidents_archive")).toContain(`again at ${NEXT}`);
    expect(await outputStop("incidents")).toBeUndefined();
  });

  it("stops short by what the loop's calls set aside, weighted, as admission does", async () => {
    today.used = { incident_read: 380_000 };
    expect(await outputStop("incidents", { reserve: 5000 })).toBeUndefined();
    today.reserve = { incident_read: 30_000, probe: 99_000 };
    expect(await outputStop("incidents", { reserve: 5000 })).toContain("output share used");
  });

  it("lets a loop with other providers go on, except where it is held to a part", async () => {
    today.used = { entailment: ceilingOf("readers") / 2 };
    expect(await outputStop("readers", { part: 0.5 })).toContain("output share used");
    today.used = { entailment: ceilingOf("readers") };
    expect(await outputStop("readers", { others: true })).toBeUndefined();
    expect(await outputStop("readers")).toContain("output share used");
  });
});

describe("without one", () => {
  beforeEach(() => vi.stubEnv("DEEPRELAY_BUDGET_ACCOUNT", ""));

  it("keeps the loop's own output ceiling, whatever the input", async () => {
    vi.stubEnv("PROBE_DAILY_OUTPUT_TOKENS", "3_000");
    expect(await outputBudget("probes")).toEqual({ used: 100, ceiling: 3000, kind: "raw" });
    expect(usedToday).toHaveBeenCalledWith(["probe"]);
    expect(await outputStop("probes")).toBeUndefined();
    vi.stubEnv("PROBE_DAILY_OUTPUT_TOKENS", "2500");
    expect(await outputStop("probes", { others: true })).toContain("daily token ceiling reached");
  });

  it("lists the count the readers and the system review share once", async () => {
    const ids = (await outputBudgets()).map((l) => l.id);
    expect(ids).toContain("readers");
    expect(ids).not.toContain("identity");
  });

  it.each(["", "0", "-5", "many"])("uses the default for a ceiling of %j", async (value) => {
    vi.stubEnv("PROBE_DAILY_OUTPUT_TOKENS", value);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await outputBudget("probes")).ceiling).toBe(80_000);
  });
});
