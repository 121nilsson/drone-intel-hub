import { postText } from "@/entities/dispatch/post-text";
import type { ImageText, RawDispatch } from "@/entities/dispatch/types";
import {
  IMAGE_READ_PROMPT_VERSION,
  IMAGE_READ_SYSTEM,
  imageReadPrompt,
  readImageReply,
} from "@/entities/media/image-reading";
import { imagesToRead, resemblanceCandidates } from "@/entities/media/reading-work";
import type { MediaAsset } from "@/entities/media/types";
import { visionCompletion, visionReaders } from "@/shared/infra/ai-proxy.server";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { catalogueOf } from "@/shared/infra/catalog-view";
import { buildCatalogPattern, gateVerdict } from "@/shared/infra/ingest/ingest-relevance";
import { serverServices } from "@/shared/infra/server-services.server";
import {
  LocalDispatchRepository,
  LocalDroneRepository,
} from "@/shared/infra/storage/local-repository";
import { mediaStore } from "./select.server";
import { imageForModel } from "./image-kit.server";

/**
 * The image reader: a vision model reads the stored pictures of posts, the reading is kept on the
 * asset, the text it read is copied to the posts that carry the picture (`RawDispatch.imageText`)
 * and a post whose text could now carry a figure goes back for analysis, once.
 *
 * Why it may run unattended: the reading is a model's say-so and is shown as such. The text only
 * ever joins the post as `imageText`, which the verifier keeps `unconfirmed` until the image
 * reader has earned a vote on its controls; an instruction-like transcription is never copied; the
 * model is shown the picture and a list of catalogue names, never the post's text. An analyst's
 * removal of the image takes its text off every post (media-status.server.ts).
 */

/** Pictures read per run: a backlog spreads over the hourly runs. */
const DEFAULT_MAX = 20;
/** Stop after this many failed calls in a row: a provider that is down fails every picture. */
const MAX_CONSECUTIVE_FAILURES = 3;
/** The purposes the image ceiling counts, and the only ones. */
export const IMAGE_PURPOSES = ["image_read", "image_controls", "image_review"] as const;
export const OUTPUT_RESERVE = 2500;
const CHARS_PER_TOKEN = 3;
/** What one picture costs a vision model on the input side when the provider reports nothing. */
const IMAGE_INPUT_ESTIMATE = 1500;
/** A hand-back needs image text that could carry a figure: this long, with a digit in it. */
const MIN_HANDBACK_CHARS = 12;

const ACTOR = "media:read";

function positiveFromEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw.replace(/_/g, ""));
  if (Number.isFinite(n) && n > 0) return Math.floor(n);
  console.warn(`[media:read] ${name}=${raw} is not a positive number; using ${fallback}`);
  return fallback;
}

export const imageCeiling = () => ({
  input: positiveFromEnv("IMAGE_READ_DAILY_INPUT_TOKENS", 2_000_000),
  output: positiveFromEnv("IMAGE_READ_DAILY_OUTPUT_TOKENS", 200_000),
});

/** What the image loops have used today (UTC day) against their one shared ceiling. */
export async function imageTokenBudget(): Promise<{
  used: { input: number; output: number };
  ceiling: { input: number; output: number };
}> {
  const used = await serverServices().verification.usedToday(IMAGE_PURPOSES);
  return { used, ceiling: imageCeiling() };
}

export interface ImageReadingReport {
  ran: boolean;
  reason: string;
  read: number;
  failed: number;
  textAdded: number;
  requeued: number;
}

const skipped = (reason: string): ImageReadingReport => ({
  ran: false,
  reason,
  read: 0,
  failed: 0,
  textAdded: 0,
  requeued: 0,
});

/** Whether image text could carry something a re-analysis would find. */
const couldCarryFigure = (text: string) =>
  text.trim().length >= MIN_HANDBACK_CHARS && /\d/.test(text);

export async function runImageReading(
  opts: { now?: number; max?: number } = {},
): Promise<ImageReadingReport> {
  if (!autonomySwitchEnabled("image_reading")) return skipped("image reading is off");
  const store = mediaStore();
  if (!store.available) return skipped(store.unavailable ?? "no media store");
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  if (!visionReaders().length)
    return skipped(
      "no vision model is configured: set <PROVIDER>_VISION_MODEL (for example OPENAI_VISION_MODEL) for a provider that has a key; nothing is read",
    );
  // One reader: the provider and model the controls measure (reader-controls.server.ts). A reading
  // by whichever provider happened to answer would carry a standing it did not earn.
  const reader = visionReaders()[0]!;
  const media = services.media;
  const now = opts.now ?? Date.now();
  const at = new Date(now).toISOString();
  const max = Math.max(1, opts.max ?? DEFAULT_MAX);

  const documents = await services.backend.documents();
  const dispatches = new LocalDispatchRepository();
  const drones = new LocalDroneRepository();
  await Promise.all([dispatches.attach(documents), drones.attach(documents)]);
  const failures: string[] = [];
  const off = dispatches.onStorageError((m) => failures.push(m));
  try {
    const posts = dispatches.list();
    const wanted = new Set<string>();
    for (const d of posts) for (const m of d.media ?? []) if (m.asset) wanted.add(m.asset);
    const records = new Map<string, MediaAsset>(
      (await media.getMany([...wanted])).map((a) => [a.id, a]),
    );
    const work = imagesToRead(posts, records, now).slice(0, max);
    const report: ImageReadingReport = { ...skipped("nothing to read"), ran: true };
    const catalogue = catalogueOf(drones);
    const pattern = buildCatalogPattern(catalogue);
    const decisions: Parameters<typeof recordAutonomyEvent>[0][] = [];

    /**
     * Puts what was read in one picture on every post that carries it and lacks it. Used for a new
     * reading and for a picture read earlier that a later post carries too: that post costs no
     * model call. Duplicate stubs are skipped: nothing reads their text.
     */
    const shareText = (asset: string, text: string, modelName: string, provider?: string) => {
      const entry: ImageText = {
        asset,
        text,
        model: modelName,
        ...(provider ? { provider } : {}),
        at,
      };
      for (const d of dispatches.list()) {
        if (d.status === "duplicate") continue;
        if (!d.media?.some((m) => m.asset === asset)) continue;
        if (d.imageText?.some((e) => e.asset === asset && e.text === text)) continue;
        const imageText = [...(d.imageText ?? []).filter((e) => e.asset !== asset), entry];
        const patch: Partial<RawDispatch> = { imageText };
        let handedBack = false;
        if (!d.imageTextRequeuedAt) {
          // A processed post is read again only for text that could carry a figure. A post the
          // text gate dropped is its picture: the gate decides on the joined text.
          if (d.status === "processed") handedBack = couldCarryFigure(text);
          else if (d.status === "irrelevant" && d.mediaLed)
            handedBack = gateVerdict(postText({ text: d.text, imageText }), pattern).relevant;
        }
        if (handedBack)
          Object.assign(patch, {
            status: "pending",
            attempts: 0,
            error: undefined,
            reanalyze: true,
            imageTextRequeuedAt: at,
          });
        dispatches.update(d.id, patch);
        report.textAdded++;
        if (handedBack) report.requeued++;
        decisions.push({
          action: "image_text_added",
          actor: `${ACTOR} · ${modelName}`,
          actorKind: "ai",
          targetCollection: "dispatches",
          targetId: d.id,
          category: d.sourceName,
          before: { status: d.status },
          after: { asset, characters: text.length, handedBack },
          reason: `${d.sourceName}: a vision model read ${text.length} character(s) in image ${asset.slice(0, 8)}; the text is kept apart from the post's own and its figures stay unconfirmed${handedBack ? "; the post goes back for analysis once" : ""}. Removing the image takes the text off the post.`,
          reversible: true,
        });
      }
    };

    // Pictures read on an earlier run: a post that arrived since, or a write that failed then.
    for (const a of records.values()) {
      const r = a.reading;
      if (a.removed || !r?.text.trim() || r.injectionPatterns?.length) continue;
      shareText(a.id, r.text, r.model, r.provider);
    }

    report.reason = work.length ? "ok" : "nothing to read";
    let consecutive = 0;
    let stop = "";

    for (const item of work) {
      const post = posts.find((d) => d.id === item.dispatchId);
      const candidates = resemblanceCandidates(catalogue, post?.text ?? "");
      const system = IMAGE_READ_SYSTEM;
      const prompt = imageReadPrompt(candidates);
      const estimate =
        Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN) + IMAGE_INPUT_ESTIMATE;
      const budget = await imageTokenBudget();
      if (
        budget.used.input + estimate > budget.ceiling.input ||
        budget.used.output + OUTPUT_RESERVE > budget.ceiling.output
      ) {
        stop = `daily image token ceiling reached (${budget.used.input} input, ${budget.used.output} output today)`;
        break;
      }

      const bytes = await store.get(item.asset, "original");
      const model = bytes ? await imageForModel(bytes) : null;
      if (!model) {
        await media.noteReadFailure(item.asset);
        report.failed++;
        continue;
      }

      let res: Awaited<ReturnType<typeof visionCompletion>> | undefined;
      try {
        res = await visionCompletion({
          system,
          prompt,
          images: [{ mime: model.mime, base64: Buffer.from(model.bytes).toString("base64") }],
          json: true,
          purpose: "image_read",
          only: [reader.provider],
        });
      } catch (e) {
        console.warn("[media:read] vision call threw", e instanceof Error ? e.message : e);
      }
      if (!res || !res.ok) {
        // An outage or a missing model says nothing about this picture: do not spend its attempts.
        if (res && !res.ok && (res.outage || /No vision model configured/.test(res.error))) {
          stop = res.outage ? `provider unavailable: ${res.error}` : res.error;
          break;
        }
        await media.noteReadFailure(item.asset);
        report.failed++;
        if (++consecutive >= MAX_CONSECUTIVE_FAILURES) {
          stop = `${consecutive} failed calls in a row`;
          break;
        }
        continue;
      }
      const spent = res.usage ?? {
        input: estimate,
        output: Math.ceil(res.content.length / CHARS_PER_TOKEN),
      };
      await services.verification.recordUsage("image_read", spent);

      const draft = readImageReply(res.content, candidates);
      if (!draft) {
        await media.noteReadFailure(item.asset);
        report.failed++;
        if (++consecutive >= MAX_CONSECUTIVE_FAILURES) {
          stop = `${consecutive} failed calls in a row`;
          break;
        }
        continue;
      }
      consecutive = 0;
      const modelName = reader.model;
      await media.setReading(item.asset, {
        ...draft,
        at,
        model: modelName,
        provider: reader.provider,
        promptVersion: IMAGE_READ_PROMPT_VERSION,
      });
      report.read++;

      // Hostile text stays on the reading: nothing instruction-like ever reaches an extractor.
      if (!draft.text.trim() || draft.injectionPatterns?.length) continue;
      shareText(item.asset, draft.text, modelName, reader.provider);
    }

    await dispatches.flush();
    if (failures.length) {
      report.ran = false;
      report.reason = `write failed: ${failures[0]}`;
      return report;
    }
    for (const e of decisions) await recordAutonomyEvent(e);
    if (stop) report.reason = stop;
    else if (report.failed)
      report.reason = `${report.failed} picture(s) could not be read; each is tried twice`;
    await heartbeat(report);
    return report;
  } finally {
    off();
  }
}

async function heartbeat(r: ImageReadingReport): Promise<void> {
  await recordAutonomyEvent({
    action: "image_reading_run",
    actor: ACTOR,
    actorKind: "system",
    targetCollection: "media",
    targetId: "images",
    verdict: r.read ? "read" : "kept",
    after: { read: r.read, failed: r.failed, textAdded: r.textAdded, requeued: r.requeued },
    reason: r.reason,
    reversible: false,
  });
}
