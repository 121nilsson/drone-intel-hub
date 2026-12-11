import {
  IMAGE_READ_PROMPT_VERSION,
  IMAGE_READ_SYSTEM,
  imageReadPrompt,
  readImageReply,
} from "@/entities/media/image-reading";
import { renderControlCard } from "@/entities/media/control-card";
import {
  CONTROL_SCRIPTS,
  addTallies,
  controlError,
  drawControlCards,
  readerStanding,
  type ControlScript,
  type ReaderStanding,
  type ReaderTallies,
} from "@/entities/media/reader-controls";
import { visionCompletion, visionReaders } from "@/shared/infra/ai-proxy.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { imageTokenBudget } from "./image-reading.server";
import { encodePng } from "./image-kit.server";

/**
 * The image reader's controls: drawn cards whose text is known are shown to the vision model the
 * way any picture is, through the same system prompt and reply parser as a real reading, and the
 * answers are tallied per script. The model is never told it is a control. A reply that cannot be
 * read, or a call that fails for one card, says nothing about fabrication and is not decided.
 *
 * Where the tallies live: in `image_reader_control_run` events, like the identity jury's. The
 * ledger keeps the newest heartbeats of all kinds and drops the oldest, so the standing covers the
 * runs still held, never more than WINDOW_MS back. Pruning removes by age and never by what a run
 * found, so it cannot hide errors selectively; if it thins the record below SETTLED, the next runs
 * draw cards again until it is full. A model or prompt change starts the count again, because the
 * tally is keyed by provider, model and prompt version.
 */

const DEFAULT_COUNT = 6;
/** Decided controls per script after which more cards would not change the standing soon. */
const SETTLED = 200;
const WINDOW_MS = 30 * 24 * 3_600_000;
/** Events read back: far more than the runs the window can hold at one run an hour. */
const EVENTS_READ = 1000;
const PURPOSE = "image_controls";
const EXAMPLES = 3;
/** Tokens a card costs when the provider reports none: the prompts, plus an image of this size. */
const CARD_INPUT_ESTIMATE = 2500;
const OUTPUT_RESERVE = 1000;

export interface ReaderControlsReport {
  ran: boolean;
  reason: string;
  decided: number;
  errors: number;
}

const skipped = (reason: string): ReaderControlsReport => ({
  ran: false,
  reason,
  decided: 0,
  errors: 0,
});

interface Reader {
  provider: string;
  model: string;
}

/** The reader a real reading uses: the first of the vision providers, as `visionCompletion` picks. */
const currentReader = (): Reader | null => visionReaders()[0] ?? null;

/** The tallies of past runs of this provider, model and prompt version, inside the window. */
async function pastTallies(reader: Reader, now: number): Promise<ReaderTallies> {
  const since = now - WINDOW_MS;
  const events = await serverServices().ledger.byActions(["image_reader_control_run"], EVENTS_READ);
  let total: ReaderTallies = {};
  for (const e of events) {
    if (Date.parse(e.at) < since) continue;
    const a = e.after as { provider?: unknown; model?: unknown; promptVersion?: unknown } | null;
    if (
      a?.provider !== reader.provider ||
      a.model !== reader.model ||
      a.promptVersion !== IMAGE_READ_PROMPT_VERSION
    )
      continue;
    total = addTallies(total, a);
  }
  return total;
}

/** What the current reader has earned, per script, or null when no vision model is configured. */
export async function imageReaderStandings(): Promise<{
  provider: string;
  model: string;
  standings: Record<ControlScript, ReaderStanding>;
} | null> {
  const reader = currentReader();
  if (!reader) return null;
  const tallies = await pastTallies(reader, Date.now());
  return {
    ...reader,
    standings: {
      latin: readerStanding(tallies.latin),
      cyrillic: readerStanding(tallies.cyrillic),
    },
  };
}

const clip = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 200);

export async function runReaderControls(
  opts: { now?: number; count?: number } = {},
): Promise<ReaderControlsReport> {
  if (!autonomySwitchEnabled("image_reading")) return skipped("image reading is off");
  const reader = currentReader();
  if (!reader)
    return skipped("no vision model configured: set <PROVIDER>_VISION_MODEL for a provider");
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? Date.now();

  const past = await pastTallies(reader, now);
  const settled = CONTROL_SCRIPTS.every((s) => (past[s]?.decided ?? 0) >= SETTLED);
  if (settled) return skipped(`both scripts have at least ${SETTLED} decided controls`);

  const overCeiling = async (estimate: number) => {
    const { used, ceiling } = await imageTokenBudget();
    return used.input + estimate > ceiling.input || used.output + OUTPUT_RESERVE > ceiling.output;
  };
  if (await overCeiling(CARD_INPUT_ESTIMATE)) return skipped("daily image token ceiling reached");

  const seed = `${reader.provider}:${reader.model}:${new Date(now).toISOString().slice(0, 13)}`;
  const cards = drawControlCards(seed, Math.max(1, opts.count ?? DEFAULT_COUNT), past);
  const run: Record<ControlScript, { decided: number; errors: number }> = {
    latin: { decided: 0, errors: 0 },
    cyrillic: { decided: 0, errors: 0 },
  };
  const examples: { lines: string[]; read: string }[] = [];
  let undecided = 0;
  let stop = "";

  try {
    for (const card of cards) {
      if (await overCeiling(CARD_INPUT_ESTIMATE)) {
        stop = "daily image token ceiling reached";
        break;
      }
      let text: string | undefined;
      try {
        const { rgba, width, height } = renderControlCard(card, { seed: card.id });
        const png = encodePng(rgba, width, height);
        const res = await visionCompletion({
          system: IMAGE_READ_SYSTEM,
          prompt: imageReadPrompt([]),
          images: [{ mime: "image/png", base64: Buffer.from(png).toString("base64") }],
          json: true,
          purpose: PURPOSE,
          only: [reader.provider],
        });
        if (!res.ok) {
          // Every provider unavailable: the rest of the run would fail the same way.
          if (res.outage) {
            stop = `vision provider unavailable: ${res.error}`.slice(0, 200);
            break;
          }
          undecided++;
          continue;
        }
        const spent = res.usage ?? {
          input: CARD_INPUT_ESTIMATE,
          output: Math.ceil(res.content.length / 3),
        };
        await services.verification.recordUsage(PURPOSE, spent);
        text = readImageReply(res.content, [])?.text;
      } catch {
        undecided++;
        continue;
      }
      if (text === undefined) {
        undecided++;
        continue;
      }
      const wrong = controlError(card, text);
      run[card.script].decided++;
      if (wrong) {
        run[card.script].errors++;
        if (examples.length < EXAMPLES) examples.push({ lines: card.lines, read: clip(text) });
      }
    }
  } finally {
    // Whatever stopped the loop, the controls already decided are on the record.
    if (run.latin.decided + run.cyrillic.decided > 0)
      await recordAutonomyEvent({
        action: "image_reader_control_run",
        actor: "media:controls",
        actorKind: "system",
        targetCollection: "media",
        targetId: "reader-controls",
        verdict: run.latin.errors + run.cyrillic.errors ? "errors" : "clean",
        after: {
          provider: reader.provider,
          model: reader.model,
          promptVersion: IMAGE_READ_PROMPT_VERSION,
          latin: run.latin,
          cyrillic: run.cyrillic,
          examples: examples.map((x) => ({ lines: x.lines.map(clip), read: x.read })),
        },
        reversible: false,
      });
  }

  const decided = run.latin.decided + run.cyrillic.decided;
  const errors = run.latin.errors + run.cyrillic.errors;
  return {
    ran: true,
    reason:
      `${stop || "drew every card due"}; ${decided} decided, ${errors} wrong` +
      (undecided ? `, ${undecided} not decided` : ""),
    decided,
    errors,
  };
}
