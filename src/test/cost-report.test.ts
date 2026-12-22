import { afterEach, describe, expect, it } from "vitest";
import type { AiUsageRow } from "@/shared/contracts/ai-usage-repo";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import type { Drone } from "@/entities/drone/types";
import { aiPrices } from "@/shared/infra/config.server";
import { buildCostReport, readCeilings } from "@/shared/infra/autonomy/cost-report.server";
import { setServerServices } from "@/shared/infra/server-services.server";
// readCeilings imports these when it is called. Loaded here, because the load takes over a second
// and a busy machine turned that into a timeout of the first test that called it.
import "@/shared/infra/verification/entailment.server";
import "@/shared/infra/catalog/brief-refresh.server";
import "@/shared/infra/sources/gap-collection.server";
import "@/shared/infra/evaluation/probes.server";
import "@/shared/infra/media/image-reading.server";

const NOW = new Date("2026-12-11T12:00:00Z");

const row = (o: Partial<AiUsageRow>): AiUsageRow => ({
  day: "2026-12-11",
  purpose: "entailment",
  provider: "groq",
  model: "m-a",
  calls: 10,
  unmetered: 0,
  input: 60_000,
  output: 40_000,
  ...o,
});

const event = (o: Partial<AutonomyEvent>): AutonomyEvent => ({
  id: "e",
  at: "2026-12-11T08:00:00Z",
  action: "entailment_vote_applied",
  actor: "x",
  actorKind: "ai",
  targetCollection: "drones",
  targetId: "d/1",
  reversible: true,
  ...o,
});

const build = (
  usage: AiUsageRow[],
  events: AutonomyEvent[] = [],
  prices = {},
  drones: Drone[] = [],
) => buildCostReport({ now: NOW, usage, prices, inputs: { events, drones }, today: null });

afterEach(() => {
  delete process.env["AI_PRICES"];
});

describe("cost report", () => {
  it("computes cost only for models that have a price", () => {
    const rep = build(
      [row({ purpose: "briefing", model: "priced" }), row({ purpose: "translate", model: "bare" })],
      [],
      { priced: { input: 1, output: 2 } },
    );
    const rows = rep.windows[1];
    const briefing = rows.find((r) => r.purpose === "briefing")!;
    const translate = rows.find((r) => r.purpose === "translate")!;
    expect(briefing.costUsd).toBeCloseTo((60_000 * 1 + 40_000 * 2) / 1e6);
    expect(translate.costUsd).toBeNull();
    expect(translate.unpriced).toEqual(["bare"]);
    expect(rep.pricesSet).toBe(1);
  });

  it("reads the price table from AI_PRICES and drops malformed entries", () => {
    process.env["AI_PRICES"] = JSON.stringify({
      ok: { input: 0.5, output: 1.5 },
      bad: { input: "x", output: 1 },
      neg: { input: -1, output: 1 },
    });
    expect(aiPrices()).toEqual({ ok: { input: 0.5, output: 1.5 } });
    process.env["AI_PRICES"] = "not json";
    expect(aiPrices()).toEqual({});
  });

  it("gives a purpose with no countable product no outcome and no yield", () => {
    const rep = build([row({ purpose: "translate" }), row({ purpose: "briefing" })]);
    for (const r of rep.windows[1]) {
      expect(r.outcome).toBeNull();
      expect(r.per1kTokens).toBeNull();
    }
  });

  it("divides a purpose's own outcome by its tokens and sorts by that yield", () => {
    const rep = build(
      [row({ purpose: "entailment" }), row({ purpose: "spec_key", input: 1000, output: 1000 })],
      [
        event({ action: "entailment_vote_applied" }),
        event({ action: "entailment_vote_applied", reversedBy: "w" }),
        event({ action: "spec_key_mapped" }),
        event({ action: "spec_key_mapped" }),
      ],
    );
    const [first, second] = rep.windows[1];
    // spec_key: 2 per 2k tokens = 1.0; entailment: 1 kept vote per 100k tokens = 0.01.
    expect(first!.purpose).toBe("spec_key");
    expect(first!.per1kTokens).toBeCloseTo(1);
    expect(second!.outcome).toEqual({ label: "votes applied, not reversed", count: 1 });
    expect(second!.per1kTokens).toBeCloseTo(0.01);
  });

  it("keeps tokens of unmetered calls out of the totals and says how many there were", () => {
    const rep = build([row({ calls: 5, unmetered: 2, input: 300, output: 100 })]);
    const r = rep.windows[1][0]!;
    expect(r.calls).toBe(5);
    expect(r.unmetered).toBe(2);
    expect(r.input + r.output).toBe(400);
  });

  it("counts only the days inside each window and events inside it", () => {
    const rep = build(
      [
        row({ day: "2026-12-11", calls: 1 }),
        row({ day: "2026-12-06", calls: 4 }),
        row({ day: "2026-11-01", calls: 9 }),
      ],
      [event({ at: "2026-12-11T01:00:00Z" }), event({ at: "2026-12-07T01:00:00Z" })],
    );
    expect(rep.windows[1][0]!.calls).toBe(1);
    expect(rep.windows[1][0]!.outcome!.count).toBe(1);
    expect(rep.windows[7][0]!.calls).toBe(5);
    expect(rep.windows[7][0]!.outcome!.count).toBe(2);
    expect(rep.windows[30][0]!.calls).toBe(5);
  });

  it("credits a verified AI claim to the tier that read it and ignores heuristic claims", () => {
    const claim = (o: object) => ({
      value: 1,
      source: "s",
      date: "2026-12-01",
      verification: { state: "verified", at: "2026-12-11T05:00:00Z" },
      ...o,
    });
    const drone = {
      id: "d",
      specs: [
        {
          claims: [
            claim({ extractionEngine: "ai", model: "a" }),
            claim({ extractionEngine: "ai", model: "b", models: ["a", "b"] }),
            claim({ extractionEngine: "heuristic" }),
            claim({
              extractionEngine: "combined",
              model: "b",
              models: ["a", "b"],
              producer: { tier: "tier1", provider: "one", model: "a" },
            }),
            claim({ extractionEngine: "combined", model: "b", producer: null }),
            claim({
              extractionEngine: "ai",
              model: "a",
              producer: { tier: "tier2", provider: "two", model: "a" },
            }),
          ],
        },
      ],
    } as unknown as Drone;
    const rep = build(
      [row({ purpose: "extraction_tier1" }), row({ purpose: "extraction_tier2" })],
      [],
      {},
      [drone],
    );
    const by = Object.fromEntries(rep.windows[1].map((r) => [r.purpose, r.outcome?.count]));
    expect(by).toEqual({ extraction_tier1: 2, extraction_tier2: 2 });
  });
});

describe("cost report per day", () => {
  it("covers the last 14 UTC days, oldest first, today last", () => {
    const rep = build([]);
    expect(rep.days).toHaveLength(14);
    expect(rep.days[0]).toBe("2026-11-28");
    expect(rep.days[13]).toBe("2026-12-11");
  });

  it("keeps the 14-day boundary in UTC and drops older days", () => {
    const rep = build([row({ day: "2026-11-28", calls: 1 }), row({ day: "2026-11-27", calls: 2 })]);
    expect(rep.daily.map((d) => d.day)).toEqual(["2026-11-28"]);
    // Late on the 11th UTC is still the 11th, whatever the server's own zone says.
    const late = buildCostReport({
      now: new Date("2026-12-11T23:59:59Z"),
      usage: [row({ day: "2026-11-28" }), row({ day: "2026-11-27" })],
      prices: {},
      inputs: { events: [], drones: [] },
      today: null,
    });
    expect(late.days[0]).toBe("2026-11-28");
    expect(late.daily).toHaveLength(1);
  });

  it("has no entry for a purpose-day without calls and sums models of one purpose-day", () => {
    const rep = build(
      [
        row({ day: "2026-12-10", model: "a", input: 100, output: 50 }),
        row({ day: "2026-12-10", model: "b", input: 10, output: 5, calls: 2 }),
        row({ day: "2026-12-09", calls: 0, input: 0, output: 0 }),
      ],
      [],
      { a: { input: 1, output: 1 } },
    );
    expect(rep.daily).toHaveLength(1);
    expect(rep.daily[0]).toMatchObject({ day: "2026-12-10", calls: 12, input: 110, output: 55 });
    expect(rep.daily[0]!.costUsd).toBeCloseTo(150 / 1e6);
  });

  it("keeps a day whose calls were all unmetered", () => {
    const rep = build([row({ calls: 3, unmetered: 3, input: 0, output: 0 })]);
    expect(rep.daily).toEqual([
      expect.objectContaining({ calls: 3, unmetered: 3, input: 0, output: 0, costUsd: null }),
    ]);
  });
});

describe("cost report model split", () => {
  it("splits a purpose by provider and model, with a price only where one is set", () => {
    const rep = build(
      [
        row({ model: "priced", input: 1000, output: 0 }),
        row({ model: "bare", provider: "mistral", input: 5000, output: 0, calls: 2, unmetered: 1 }),
        row({ model: "priced", day: "2026-12-10", input: 1000, output: 1000 }),
      ],
      [],
      { priced: { input: 1, output: 1 } },
    );
    const r = rep.windows[7][0]!;
    expect(r.models.map((m) => [m.provider, m.model])).toEqual([
      ["mistral", "bare"],
      ["groq", "priced"],
    ]);
    expect(r.models[0]).toMatchObject({ calls: 2, unmetered: 1, costUsd: null });
    expect(r.models[1]).toMatchObject({ calls: 20, input: 2000, output: 1000 });
    expect(r.models[1]!.costUsd).toBeCloseTo(3000 / 1e6);
  });
});

describe("cost report ceilings", () => {
  afterEach(() => setServerServices(null));

  const services = (o: {
    usedToday?: (p: readonly string[]) => Promise<unknown>;
    events?: unknown;
  }) =>
    setServerServices({
      verification: {
        usedToday:
          o.usedToday ??
          (async (p: readonly string[]) =>
            p.includes("dossier_brief") ? { input: 7, output: 3 } : { input: 100, output: 10 }),
      },
      ledger: { byActions: async () => o.events ?? [] },
    } as never);

  it("reads each ceiling's own use", async () => {
    const recent = new Date(Date.now() - 3_600_000).toISOString();
    const old = new Date(Date.now() - 2 * 86_400_000).toISOString();
    services({ events: [{ at: recent }, { at: recent }, { at: old }] });
    const [reader, brief, gap] = await readCeilings(true);
    expect(reader!.id).toBe("reader");
    expect(reader!.tokens!.used).toEqual({ input: 100, output: 10 });
    expect(reader!.tokens!.ceiling.input).toBeGreaterThan(0);
    expect(brief!.tokens!.used).toEqual({ input: 7, output: 3 });
    expect(brief!.tokens!.ceiling.input).toBeGreaterThan(0);
    expect(gap!.searches!.used).toBe(2);
    expect(gap!.searches!.ceiling).toBeGreaterThanOrEqual(0);
    for (const c of [reader!, brief!, gap!]) expect(c.unavailable).toBeUndefined();
  });

  it("reports a failed read as unavailable with its reason and keeps the others", async () => {
    services({
      usedToday: async (p) => {
        if (p.includes("dossier_brief")) throw new Error("brief table down");
        return { input: 1, output: 2 };
      },
    });
    const [reader, brief, gap] = await readCeilings(true);
    expect(brief!.unavailable).toBe("brief table down");
    expect(brief!.tokens).toBeUndefined();
    expect(reader!.tokens!.used).toEqual({ input: 1, output: 2 });
    expect(gap!.searches!.used).toBe(0);
  });

  it("says no database rather than showing zero use", async () => {
    const all = await readCeilings(false);
    expect(all.map((c) => c.unavailable)).toEqual(Array(5).fill("no database configured"));
  });

  it("carries the ceilings into the report", () => {
    const ceilings = [{ id: "reader", name: "n", stops: "s", counted: "c" } as const];
    expect(buildCostReport({ ...baseArgs(), ceilings: [...ceilings] }).ceilings).toHaveLength(1);
    expect(build([]).ceilings).toEqual([]);
  });
});

const baseArgs = () => ({
  now: NOW,
  usage: [],
  prices: {},
  inputs: { events: [], drones: [] },
  today: null,
});
