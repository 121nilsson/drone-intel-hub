import { producingTier } from "@/entities/drone/model-yield";
import { aiPrices, type ModelPrice } from "@/shared/infra/config.server";
import type { AiUsageRow } from "@/shared/contracts/ai-usage-repo";
import {
  COST_SERIES_DAYS,
  COST_WINDOWS,
  type CostCeiling,
  type CostDayRow,
  type CostReport,
  type CostRow,
  type CostWindow,
  type PurposeOutcome,
} from "@/shared/contracts/cost-report";
import type { AutonomyEvent, TokenUsageToday } from "@/shared/contracts/verification";
import type { Drone } from "@/entities/drone/types";
import { stateWithoutHolds } from "@/entities/drone/verification-held";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * What the AI loops cost and what each bought: spend per purpose from the proxy's own accounting
 * (ai_usage_by_purpose), joined to outcomes the system already keeps. It measures. What it is for:
 * the owner sizing the daily ceilings, and a model-route loop reading the same usage port to pick a
 * cheaper model that verifies as often. There is deliberately no composite score: each purpose
 * shows its own outcome, named, beside its tokens.
 */

export interface OutcomeInputs {
  events: readonly AutonomyEvent[];
  drones: readonly Drone[];
}

/** The ledger kinds the outcomes read. */
export const OUTCOME_EVENT_KINDS = [
  "candidate_auto_merged",
  "candidate_auto_promoted",
  "entailment_vote_applied",
  "spec_key_mapped",
  "system_reviewed",
] as const;

/** The actor auto-triage writes for a candidate its adjudicator decided (auto-triage.ts). */
const TRIAGE_ADJUDICATION_ACTOR = "triage:adjudication";

const DAY_MS = 86_400_000;

/** UTC midnight that starts a window of `days` days ending today, as the usage table counts days. */
export function windowStart(now: Date, days: number): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - (days - 1) * DAY_MS;
}

const NOT_AI_ENGINE = new Set(["heuristic", "reference", "analyst"]);

/**
 * The outcome each purpose can honestly be credited with, counted over the window. A purpose not
 * returned has none: translation, briefing, dossier brief, procurement, requote, controls, jury and
 * evaluation adjudication feed something else and leave no record of their own to count.
 *
 * - extraction uses the producing tier, falling back to reader counts for legacy claims.
 * - adjudication: candidates auto-triage merged or promoted on the adjudicator's verdict.
 * - contradiction: claims the contradiction check ruled on.
 * - entailment, spec_key: decisions applied in the window and not since reversed.
 * - identity: system reviews written.
 */
export function outcomesFor(inputs: OutcomeInputs, start: number): Map<string, PurposeOutcome> {
  const inWindow = (at: string | undefined) => {
    const t = at ? Date.parse(at) : NaN;
    return Number.isFinite(t) && t >= start;
  };
  const out = new Map<string, PurposeOutcome>();
  const add = (purpose: string, label: string) => {
    const o = out.get(purpose) ?? { label, count: 0 };
    o.count++;
    out.set(purpose, o);
  };
  const eventsOf = (kind: string, keep = (_e: AutonomyEvent) => true) =>
    inputs.events.filter((e) => e.action === kind && inWindow(e.at) && keep(e));

  for (const d of inputs.drones)
    for (const spec of d.specs)
      for (const c of spec.claims) {
        const tier = producingTier(c);
        if (
          tier &&
          // Without holds: this counts what the extraction tier produced, which a hold does not change.
          c.verification &&
          stateWithoutHolds(c.verification) === "verified" &&
          inWindow(c.verification.at) &&
          (c.producer || (c.extractionEngine && !NOT_AI_ENGINE.has(c.extractionEngine)))
        )
          add(`extraction_${tier}`, "claims verified");
        if (inWindow(c.adjudication?.at)) add("contradiction", "claims ruled on");
      }

  for (const kind of ["candidate_auto_merged", "candidate_auto_promoted"])
    for (const _ of eventsOf(kind, (e) => e.actor === TRIAGE_ADJUDICATION_ACTOR))
      add("adjudication", "candidates decided");
  for (const _ of eventsOf("entailment_vote_applied", (e) => !e.reversedBy))
    add("entailment", "votes applied, not reversed");
  for (const _ of eventsOf("spec_key_mapped", (e) => !e.reversedBy))
    add("spec_key", "keys mapped, not reversed");
  for (const _ of eventsOf("system_reviewed")) add("identity", "systems reviewed");
  return out;
}

const priceOf = (
  prices: Readonly<Record<string, ModelPrice>>,
  provider: string,
  model: string,
): ModelPrice | undefined => prices[`${provider}:${model}`] ?? prices[model];

/** One window's rows: spend per purpose, priced where a price is set, with its outcome. */
export function costRows(
  usage: readonly AiUsageRow[],
  prices: Readonly<Record<string, ModelPrice>>,
  outcomes: ReadonlyMap<string, PurposeOutcome>,
  startDay: string,
): CostRow[] {
  const byPurpose = new Map<string, CostRow>();
  for (const u of usage) {
    if (u.day < startDay) continue;
    const row = byPurpose.get(u.purpose) ?? {
      purpose: u.purpose,
      calls: 0,
      unmetered: 0,
      input: 0,
      output: 0,
      costUsd: null,
      unpriced: [],
      outcome: outcomes.get(u.purpose) ?? null,
      per1kTokens: null,
      models: [],
    };
    row.calls += u.calls;
    row.unmetered += u.unmetered;
    row.input += u.input;
    row.output += u.output;
    const price = priceOf(prices, u.provider, u.model);
    const cost = price ? (u.input * price.input + u.output * price.output) / 1e6 : null;
    if (cost !== null) {
      row.costUsd = (row.costUsd ?? 0) + cost;
    } else if (u.calls > 0 && !row.unpriced.includes(u.model)) {
      row.unpriced.push(u.model);
    }
    const m = row.models.find((x) => x.provider === u.provider && x.model === u.model);
    if (m) {
      m.calls += u.calls;
      m.unmetered += u.unmetered;
      m.input += u.input;
      m.output += u.output;
      if (cost !== null) m.costUsd = (m.costUsd ?? 0) + cost;
    } else {
      row.models.push({
        provider: u.provider,
        model: u.model,
        calls: u.calls,
        unmetered: u.unmetered,
        input: u.input,
        output: u.output,
        costUsd: cost,
      });
    }
    byPurpose.set(u.purpose, row);
  }
  const rows = [...byPurpose.values()];
  for (const r of rows) {
    r.models.sort((a, b) => b.input + b.output - (a.input + a.output) || b.calls - a.calls);
    const tokens = r.input + r.output;
    r.per1kTokens = r.outcome && tokens > 0 ? r.outcome.count / (tokens / 1000) : null;
  }
  // Best yield first; what has an outcome but no tokens to divide by, then what has no outcome,
  // biggest spender first.
  return rows.sort(
    (a, b) =>
      (b.per1kTokens ?? -1) - (a.per1kTokens ?? -1) ||
      Number(b.outcome !== null) - Number(a.outcome !== null) ||
      b.input + b.output - (a.input + a.output),
  );
}

/** The last `COST_SERIES_DAYS` UTC days, oldest first, today last. */
export function seriesDays(now: Date): string[] {
  const start = windowStart(now, COST_SERIES_DAYS);
  return Array.from({ length: COST_SERIES_DAYS }, (_, i) =>
    new Date(start + i * DAY_MS).toISOString().slice(0, 10),
  );
}

/**
 * Per day and purpose over `days`, summed across models. A purpose-day without calls has no entry:
 * the page shows a dash for it, never a zero that would pass for a measured day.
 */
export function dailyRows(
  usage: readonly AiUsageRow[],
  prices: Readonly<Record<string, ModelPrice>>,
  days: readonly string[],
): CostDayRow[] {
  const inSeries = new Set(days);
  const byKey = new Map<string, CostDayRow>();
  for (const u of usage) {
    if (!inSeries.has(u.day) || u.calls <= 0) continue;
    const key = `${u.day}|${u.purpose}`;
    const row = byKey.get(key) ?? {
      day: u.day,
      purpose: u.purpose,
      calls: 0,
      unmetered: 0,
      input: 0,
      output: 0,
      costUsd: null,
    };
    row.calls += u.calls;
    row.unmetered += u.unmetered;
    row.input += u.input;
    row.output += u.output;
    const price = priceOf(prices, u.provider, u.model);
    if (price)
      row.costUsd = (row.costUsd ?? 0) + (u.input * price.input + u.output * price.output) / 1e6;
    byKey.set(key, row);
  }
  return [...byKey.values()].sort(
    (a, b) => a.day.localeCompare(b.day) || a.purpose.localeCompare(b.purpose),
  );
}

/** The whole report from what was read; pure, so a test can hold every input. */
export function buildCostReport(args: {
  now: Date;
  usage: readonly AiUsageRow[];
  prices: Readonly<Record<string, ModelPrice>>;
  inputs: OutcomeInputs;
  today: TokenUsageToday | null;
  ceilings?: CostCeiling[];
}): CostReport {
  const windows = {} as Record<CostWindow, CostRow[]>;
  for (const days of COST_WINDOWS) {
    const start = windowStart(args.now, days);
    windows[days] = costRows(
      args.usage,
      args.prices,
      outcomesFor(args.inputs, start),
      new Date(start).toISOString().slice(0, 10),
    );
  }
  const days = seriesDays(args.now);
  return {
    generatedAt: args.now.toISOString(),
    today: args.today,
    ceilings: args.ceilings ?? [],
    pricesSet: Object.keys(args.prices).length,
    windows,
    days,
    daily: dailyRows(args.usage, args.prices, days),
  };
}

/**
 * One ceiling's use, or why it could not be read. Each is read on its own so one failing store
 * does not hide the others. The counting stays with the module that enforces the ceiling.
 */
async function ceilingOf(
  base: Pick<CostCeiling, "id" | "name" | "stops" | "counted">,
  read: () => Promise<Pick<CostCeiling, "tokens" | "searches">>,
): Promise<CostCeiling> {
  try {
    return { ...base, ...(await read()) };
  } catch (e) {
    return { ...base, unavailable: e instanceof Error ? e.message : String(e) };
  }
}

export async function readCeilings(sql: boolean): Promise<CostCeiling[]> {
  const noDb = async (): Promise<never> => {
    throw new Error("no database configured");
  };
  return await Promise.all([
    ceilingOf(
      {
        id: "reader",
        name: "Second reader and its checks",
        stops:
          "The second reader, its controls, the identity and spec-key reviews, the jury and the relevance reader stop for the day.",
        counted:
          "Tokens (estimated where a provider reports none), UTC day, one count for all of them",
      },
      sql
        ? async () => {
            const { tokenUsageToday } =
              await import("@/shared/infra/verification/entailment.server");
            const t = await tokenUsageToday();
            return { tokens: { used: { input: t.input, output: t.output }, ceiling: t.ceiling } };
          }
        : noDb,
    ),
    ceilingOf(
      {
        id: "dossier_brief",
        name: "Dossier briefs",
        stops: "No new dossier brief is written until tomorrow; the readers are not affected.",
        counted: "Tokens (estimated where a provider reports none), UTC day, briefs only",
      },
      sql
        ? async () => {
            const { briefCeiling, briefUsageToday } =
              await import("@/shared/infra/catalog/brief-refresh.server");
            return { tokens: { used: await briefUsageToday(), ceiling: briefCeiling() } };
          }
        : noDb,
    ),
    ceilingOf(
      {
        id: "gap_search",
        name: "Gap searches",
        stops: "The loop that searches the web for missing figures stops searching.",
        counted: "Searches (not tokens), rolling last 24 hours",
      },
      sql
        ? async () => {
            const { gapSearchesToday } =
              await import("@/shared/infra/sources/gap-collection.server");
            const g = await gapSearchesToday();
            return { searches: { used: g.used, ceiling: g.budget } };
          }
        : noDb,
    ),
    ceilingOf(
      {
        id: "probe",
        name: "Known-answer probes",
        stops:
          "No further probe is run until tomorrow; the pipeline and the readers are not affected.",
        counted: "Tokens (estimated where a provider reports none), UTC day, probes only",
      },
      sql
        ? async () => {
            const { probeCeiling, probeUsageToday } =
              await import("@/shared/infra/evaluation/probes.server");
            return { tokens: { used: await probeUsageToday(), ceiling: probeCeiling() } };
          }
        : noDb,
    ),
    ceilingOf(
      {
        id: "image_read",
        name: "Image reading",
        stops:
          "No picture is read by a vision model until tomorrow; the stored pictures and the other readers are not affected.",
        counted:
          "Tokens (estimated where a provider reports none), UTC day, image reading and its controls",
      },
      sql
        ? async () => {
            const { imageTokenBudget } = await import("@/shared/infra/media/image-reading.server");
            const b = await imageTokenBudget();
            return { tokens: { used: b.used, ceiling: b.ceiling } };
          }
        : noDb,
    ),
    ceilingOf(
      {
        id: "incident_read",
        name: "Incident reading",
        stops: "No further new post is read for incidents until tomorrow.",
        counted:
          "Tokens (estimated where a provider reports none), UTC day, new posts and the reader's controls",
      },
      sql
        ? async () => {
            const { incidentBudget } = await import("@/shared/infra/incidents/reader.server");
            return { tokens: await incidentBudget() };
          }
        : noDb,
    ),
    ceilingOf(
      {
        id: "incident_backfill",
        name: "Incident reading, archive",
        stops: "No further archived post is read for incidents until tomorrow.",
        counted: "Tokens (estimated where a provider reports none), UTC day, posts of 2 to 30 days",
      },
      sql
        ? async () => {
            const { incidentBackfillBudget } =
              await import("@/shared/infra/incidents/reader.server");
            return { tokens: await incidentBackfillBudget() };
          }
        : noDb,
    ),
  ]);
}

/** Read the stores and build the report. Without a database the usage is empty and so is the report. */
export async function costReport(now = new Date()): Promise<CostReport> {
  const services = serverServices();
  const usage = await services.aiUsage.since(Math.max(...COST_WINDOWS));
  const sql = services.backend.capabilities.sql;
  const events = sql ? await services.ledger.byActions(OUTCOME_EVENT_KINDS, 5000) : [];
  const drones = sql
    ? ((await (await services.backend.documents()).load("drones")) ?? []).map((r) => r.doc as Drone)
    : [];
  const { tokenUsageToday } = await import("@/shared/infra/verification/entailment.server");
  return buildCostReport({
    now,
    usage,
    prices: aiPrices(),
    inputs: { events, drones },
    today: sql ? await tokenUsageToday() : null,
    ceilings: await readCeilings(sql),
  });
}
