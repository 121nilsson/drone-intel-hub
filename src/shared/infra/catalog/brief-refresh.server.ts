import { catalogueView } from "@/entities/drone/identity-group";
import type { Drone } from "@/entities/drone/types";
import { DocumentConflictError } from "@/shared/contracts/store";
import { chatCompletionOnce } from "@/shared/infra/ai-proxy.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import {
  briefFields,
  briefRequest,
  briefStatus,
  latestReportAt,
  parseBriefReply,
} from "@/shared/infra/dossier-brief";
import { readProviderEnvConfig } from "@/shared/infra/provider-env.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { DEFAULT_SETTINGS } from "@/shared/infra/settings-defaults";
import {
  buildSystemEvidenceDigest,
  type SystemEvidenceDigest,
} from "@/shared/infra/system-evidence-digest";

/**
 * Dossier briefs written when the evidence changes, not when someone opens the page. Each run
 * takes up to BRIEFS_PER_RUN entries whose brief is missing or whose facts changed (the
 * fingerprint the page uses, `briefStatus`), those with reports in the last week first, and stops
 * at BRIEF_RUN_MS or the daily token ceiling, whichever comes first. An entry with nothing to
 * brief (`briefStatus` "empty") is not due, and a stored brief holding "[object Object]" counts
 * as missing.
 *
 * Why it may run unattended: a brief is derived text. It decides nothing about the catalogue, so
 * there is no ledger event; the task run is the record. The write goes to the stored document
 * at the revision this run read: if the entry moved while the model was reading, the brief is
 * dropped and the next run takes it, never laid over newer data. A reply that does not parse is
 * not stored and the previous brief stays. Age alone never triggers a rewrite.
 */

export const BRIEFS_PER_RUN = 20;
/**
 * A run ends when this much wall-clock time has passed, before it starts another call. The job is
 * hourly and the shared transport paces at PROVIDER_RPM, so this keeps a run well inside its hour.
 */
export const BRIEF_RUN_MS = 8 * 60_000;
export const RECENT_REPORT_MS = 7 * 24 * 3_600_000;
/** The purpose its tokens are counted under: its own row, so briefs cannot starve the readers. */
export const BRIEF_PURPOSE = "dossier_brief";
const OUTPUT_RESERVE = 2500;
const CHARS_PER_TOKEN = 3;

/** A positive whole number from the environment, else the default; never 0 or NaN. */
function positiveFromEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw.replace(/_/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/**
 * The job's own daily ceiling, read at call time. A brief measured about 1.9k tokens in and 4.3k
 * out (2026-12-11), so the output side binds: 150k a day was about 34 briefs and a backlog of
 * ~1,000 took a month. 600k is about 139 a day, the backlog in about a week, then a steady state
 * of the few entries whose facts change each day.
 */
export const briefCeiling = () => ({
  input: positiveFromEnv("BRIEF_DAILY_INPUT_TOKENS", 1_000_000),
  output: positiveFromEnv("BRIEF_DAILY_OUTPUT_TOKENS", 600_000),
});

/** What the briefs have used today (UTC day), the figure the ceiling above is checked against. */
export const briefUsageToday = () => serverServices().verification.usedToday([BRIEF_PURPOSE]);

export interface BriefRefreshReport {
  ran: boolean;
  reason: string;
  /** Entries whose brief was missing or out of date when the run began. */
  due: number;
  written: string[];
  /** Briefs not stored: a conflicting write, an unusable reply, a failed call. */
  dropped: number;
}

const skipped = (reason: string): BriefRefreshReport => ({
  ran: false,
  reason,
  due: 0,
  written: [],
  dropped: 0,
});

/**
 * Recently reported entries first (newest report first), then the rest with the oldest brief
 * first, an entry that never had one before all of them.
 */
export function briefQueue(entries: readonly Drone[], now: number): Drone[] {
  const keyed = entries.map((d) => ({
    d,
    reported: latestReportAt(d),
    written: d.llmSummaryGeneratedAt ? Date.parse(d.llmSummaryGeneratedAt) : 0,
  }));
  const recent = (k: (typeof keyed)[number]) =>
    k.reported !== undefined && now - k.reported <= RECENT_REPORT_MS;
  const byOldest = (a: (typeof keyed)[number], b: (typeof keyed)[number]) =>
    (Number.isFinite(a.written) ? a.written : 0) - (Number.isFinite(b.written) ? b.written : 0);
  return [
    ...keyed.filter(recent).sort((a, b) => b.reported! - a.reported! || byOldest(a, b)),
    ...keyed.filter((k) => !recent(k)).sort(byOldest),
  ].map((k) => k.d);
}

export async function runBriefRefresh(
  opts: { now?: Date; max?: number; budgetMs?: number; clock?: () => number } = {},
): Promise<BriefRefreshReport> {
  const clock = opts.clock ?? Date.now;
  const startedAt = clock();
  const budgetMs = opts.budgetMs ?? BRIEF_RUN_MS;
  if (!autonomySwitchEnabled("brief_refresh")) return skipped("switched off");
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const env = await readProviderEnvConfig();
  if (!env.hasKey) return skipped("no AI provider configured");
  const now = opts.now ?? new Date();
  const max = opts.max ?? BRIEFS_PER_RUN;

  const documents = await services.backend.documents();
  const rows = new Map<string, { doc: Drone; rev: number }>();
  for (const r of (await documents.load("drones")) ?? []) rows.set(r.doc.id, r);

  // The page builds the brief from the merge group as one entry, so the job does too; the write
  // goes to the stored document that owns it.
  const view = catalogueView([...rows.values()].map((r) => r.doc));
  const queue = briefQueue(
    view.filter((v) => rows.has(v.id) && !rows.get(v.id)!.doc.mergedInto),
    now.getTime(),
  );
  // Count every due entry but retain digests only for the bounded batch we can send.
  const batch: { entry: Drone; digest: SystemEvidenceDigest }[] = [];
  let due = 0;
  for (const entry of queue) {
    const digest = buildSystemEvidenceDigest(entry);
    if (!briefStatus(entry, digest).needsWork) continue;
    due++;
    if (batch.length < max) batch.push({ entry, digest });
  }
  const report: BriefRefreshReport = { ...skipped("ok"), ran: true, due };
  const ceiling = briefCeiling();

  for (const { entry, digest } of batch) {
    if (clock() - startedAt >= budgetMs) {
      report.reason = `time budget of ${Math.round(budgetMs / 1000)} s reached`;
      break;
    }
    const row = rows.get(entry.id)!;
    const { fingerprint } = digest;
    const { system, prompt } = briefRequest(entry, digest);
    const estimate = Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN);
    const used = await briefUsageToday();
    if (used.input + estimate > ceiling.input || used.output + OUTPUT_RESERVE > ceiling.output) {
      report.reason = "daily token ceiling reached";
      break;
    }
    let result: Awaited<ReturnType<typeof chatCompletionOnce>>;
    try {
      result = await chatCompletionOnce({
        model: env.tier2Model ?? DEFAULT_SETTINGS.tier2Model,
        system,
        prompt,
        json: true,
        tier: "tier2",
        purpose: BRIEF_PURPOSE,
      });
    } catch (e) {
      report.dropped++;
      console.warn(`[dossier:briefs] call for ${entry.id} threw`, e);
      continue;
    }
    if (!result.ok) {
      // A provider outage ends the run quietly; anything else costs this entry its turn.
      if (result.outage) {
        report.reason = "provider outage";
        break;
      }
      await services.verification.recordUsage(BRIEF_PURPOSE, { input: estimate, output: 0 });
      report.dropped++;
      continue;
    }
    await services.verification.recordUsage(
      BRIEF_PURPOSE,
      result.usage ?? {
        input: estimate,
        output: Math.ceil(result.content.length / CHARS_PER_TOKEN),
      },
    );
    const brief = parseBriefReply(result.content);
    if (!brief) {
      report.dropped++;
      continue;
    }
    try {
      await documents.put(
        "drones",
        { ...row.doc, ...briefFields(brief, fingerprint, now.toISOString()) },
        row.rev,
      );
      report.written.push(entry.id);
    } catch (e) {
      if (!(e instanceof DocumentConflictError)) throw e;
      report.dropped++;
    }
  }
  if (report.reason === "ok" && !due) report.reason = "nothing due";
  else if (report.reason === "ok" && due > batch.length)
    report.reason = `tried ${max}, the per-run cap`;
  return report;
}
