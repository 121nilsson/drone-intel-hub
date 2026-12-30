import { buildBriefing, entryResolver } from "@/entities/briefing/briefing-data";
import { catalogueView } from "@/entities/drone/identity-group";
import type { Incident } from "@/entities/incident/types";
import {
  parseBriefingSummaryStored,
  type BriefingSummaryAnswer,
  type BriefingSummaryStored,
} from "@/shared/contracts/briefing-summary";
import { DEFAULT_SETTINGS } from "@/shared/infra/settings-defaults";
import { BRIEFING_SUMMARY_SYSTEM } from "@/shared/contracts/ai";
import { untrusted } from "@/shared/infra/untrusted-text";
import { chatCompletionOnce } from "@/shared/infra/ai-proxy.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { incidentOverview } from "@/shared/infra/incidents/incidents.server";
import { readProviderEnvConfig } from "@/shared/infra/provider-env.server";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * The executive summary of the front page. A job writes it once a day and a reader may ask for a
 * new one with the page's button; opening the page only reads what is stored, whatever its age.
 *
 * It is derived text and decides nothing about the catalogue, so there is no ledger event: the task
 * run is the record. The stored text is replaced only by a finished new one.
 */

/** A reply outside this is no summary (an empty answer, a runaway one) and is not stored. */
const MIN_CHARS = 20;
const MAX_CHARS = 20_000;
/** The job has one time a day, so it asks again before it leaves yesterday's text standing. */
export const BRIEFING_ATTEMPTS = 3;
const RETRY_MS = 5 * 60_000;

/** The stored summary; null when there is none, or none that can be read. */
export async function readSharedBriefingSummary(): Promise<BriefingSummaryStored | null> {
  return parseBriefingSummaryStored(await serverServices().briefing.readSummary());
}

/** What opening the page gets. It reads and never writes: only the job and the button do. */
export async function briefingSummaryAnswer(): Promise<BriefingSummaryAnswer> {
  if (!serverServices().backend.capabilities.sql) return { status: "no_db" };
  const [stored, { hasKey }] = await Promise.all([
    readSharedBriefingSummary(),
    readProviderEnvConfig(),
  ]);
  return {
    status: "server",
    stored,
    canWrite: hasKey,
    daily: hasKey && autonomySwitchEnabled("briefing_summary"),
  };
}

/** Nothing to write from or with. Asking again in five minutes would not change it. */
class CannotWrite extends Error {}

/** The week as the page's panels show it, from what is stored now. Null in a week with no report. */
async function weekContext(now: number): Promise<string | null> {
  const documents = await serverServices().backend.documents();
  const [drones, dispatches, incidents] = await Promise.all([
    documents.load("drones"),
    documents.load("dispatches"),
    // Without the incidents the summary is poorer and still true, so it is written all the same.
    incidentOverview(7, now).then(
      (o): readonly Incident[] => o.incidents,
      (e: unknown) => {
        console.error("[briefing:summary] the week's incidents could not be read", e);
        return [];
      },
    ),
  ]);
  const stored = (drones ?? []).map((r) => r.doc);
  const shown = catalogueView(stored);
  const posts = (dispatches ?? []).map((r) => r.doc);
  const week = buildBriefing(shown, posts, now, incidents, entryResolver(shown, stored));
  return week.reports ? week.context : null;
}

async function write(now: number): Promise<BriefingSummaryStored> {
  const env = await readProviderEnvConfig();
  if (!env.hasKey) throw new CannotWrite("no AI provider configured");
  const context = await weekContext(now);
  if (!context) throw new CannotWrite("no analysed report in the last seven days");
  // No key or URL here: the transport resolves both per provider, so the summary falls through
  // the same chain as extraction instead of being pinned to one provider's credentials.
  const r = await chatCompletionOnce({
    model: env.tier2Model ?? DEFAULT_SETTINGS.tier2Model,
    json: false,
    system: BRIEFING_SUMMARY_SYSTEM,
    prompt: untrusted(context, "week"),
    tier: "tier2",
    purpose: "briefing",
  });
  if (!r.ok) throw new Error(r.error);
  const summary = r.content.trim();
  if (summary.length < MIN_CHARS || summary.length > MAX_CHARS)
    throw new Error(`unusable reply of ${summary.length} characters`);
  const entry: BriefingSummaryStored = { summary, generatedAt: Date.now() };
  await serverServices().briefing.writeSummary(entry);
  return entry;
}

let writing: Promise<BriefingSummaryStored> | undefined;

/** Writes and stores a new summary. Whoever asks while one is being written gets that one. */
export function writeSharedBriefingSummary(now = Date.now()): Promise<BriefingSummaryStored> {
  writing ??= write(now).finally(() => {
    writing = undefined;
  });
  return writing;
}

export interface BriefingSummaryReport {
  ran: boolean;
  reason: string;
  /** Length of the stored text. */
  chars: number;
  attempts: number;
}

const skipped = (reason: string): BriefingSummaryReport => ({
  ran: false,
  reason,
  chars: 0,
  attempts: 0,
});

/** The daily job. Throws the last failure, so the run is recorded as failed and the text stays. */
export async function runBriefingSummary(
  opts: { wait?: (ms: number) => Promise<void> } = {},
): Promise<BriefingSummaryReport> {
  if (!autonomySwitchEnabled("briefing_summary")) return skipped("switched off");
  if (!serverServices().backend.capabilities.sql) return skipped("no database configured");
  const wait = opts.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  for (let attempt = 1; ; attempt++) {
    try {
      const { summary } = await writeSharedBriefingSummary();
      return { ran: true, reason: "ok", chars: summary.length, attempts: attempt };
    } catch (e) {
      if (e instanceof CannotWrite) return skipped(e.message);
      if (attempt >= BRIEFING_ATTEMPTS) throw e;
      console.warn(`[briefing:summary] attempt ${attempt} failed, trying again`, e);
      await wait(RETRY_MS);
    }
  }
}
