import { SHARE_SPENT } from "@/entities/ops/loop-shares";
import {
  IMAGE_READ_SYSTEM,
  imageReadPrompt,
  MAX_RESEMBLANCE_CANDIDATES,
  readImageReply,
  type ResemblanceCandidate,
} from "@/entities/media/image-reading";
import type { Drone } from "@/entities/drone/types";
import type { ImageReading, MediaAsset } from "@/entities/media/types";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { visionCompletion, visionReaders } from "@/shared/infra/ai-proxy.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { outputStop } from "@/shared/infra/loop-budget.server";
import { imageForModel } from "./image-kit.server";
import { mediaStore } from "./select.server";

/**
 * The second reader of a picture's resemblance (media:review). The first reader said "this looks
 * like X"; here a vision model of ANOTHER provider is shown the same picture and the same kind of
 * list, in an order that gives nothing away, and is not told the first answer nor shown the post.
 * It names the same entry: the note is stamped "second reader agrees". It names another entry or
 * none: the note is struck and kept, with the reason (`resembles.withdrawn`), and one ledger event
 * says so.
 *
 * A resemblance is a displayed say-so that no gate, consensus rule or identity loop reads
 * (src/test/image-observations-not-evidence.test.ts), so withdrawing it changes nothing in the
 * catalogue. An unparseable reply or a failed call decides nothing and is retried next run.
 */

/** Pictures reviewed in one run. */
const MAX_PER_RUN = 10;
/** Assets with a live resemblance looked at to find the ones not yet reviewed. */
const SCAN = 200;
/** What one picture costs a model as input, whatever its size: images are downscaled to one tile grid. */
const IMAGE_INPUT_TOKENS = 1600;
const CHARS_PER_TOKEN = 3;

export interface ImageReviewReport {
  ran: boolean;
  reason: string;
  reviewed: number;
  kept: number;
  withdrawn: number;
  /** Work was waiting and something other than the run's own cap stopped it. */
  cutShort?: boolean;
}

const skipped = (reason: string): ImageReviewReport => ({
  ran: false,
  reason,
  reviewed: 0,
  kept: 0,
  withdrawn: 0,
});

/** One line per entry: class, country, domain. No hint about any picture. */
const noteOf = (d: Drone) => [d.systemClass, d.origin, d.domain].filter(Boolean).join(", ");

/**
 * The list the second reader chooses from: the entry the first reader named, and up to eleven
 * others that are close to it (same domain, same class) so the choice is a real one. Sorted by id,
 * so the position of the first answer says nothing.
 */
export function reviewCandidates(
  drones: readonly Drone[],
  namedId: string,
): ResemblanceCandidate[] {
  const live = drones.filter((d) => !d.mergedInto);
  const named = live.find((d) => d.id === namedId);
  if (!named) return [];
  const closeness = (d: Drone) =>
    (d.domain === named.domain ? 2 : 0) +
    (d.systemClass && d.systemClass === named.systemClass ? 1 : 0);
  const others = live
    .filter((d) => d.id !== namedId)
    .sort((a, b) => closeness(b) - closeness(a) || a.id.localeCompare(b.id))
    .slice(0, MAX_RESEMBLANCE_CANDIDATES - 1);
  return [named, ...others]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((d) => ({ id: d.id, name: d.name, note: noteOf(d) }));
}

export async function runImageReview(
  opts: { now?: number; max?: number } = {},
): Promise<ImageReviewReport> {
  if (!autonomySwitchEnabled("image_review")) return skipped("image review is off");
  const store = mediaStore();
  if (!store.available) return skipped(store.unavailable ?? "no media store");
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const readers = visionReaders();
  if (new Set(readers.map((r) => r.provider)).size < 2)
    return skipped(
      "a second opinion needs a second provider with a vision model: set <PROVIDER>_VISION_MODEL for another provider",
    );

  const now = opts.now ?? Date.now();
  const at = new Date(now).toISOString();
  const max = opts.max ?? MAX_PER_RUN;
  const media = services.media;

  const documents = await services.backend.documents();
  const catalogue = new LocalDroneRepository();
  await catalogue.attach(documents);
  const drones = catalogue.list();

  const due = (await media.withResemblance(SCAN)).filter(
    (a) => a.reading?.resembles && !a.reading.resembles.reviewed && !a.removed,
  );

  const report: ImageReviewReport = { ran: true, reason: "", reviewed: 0, kept: 0, withdrawn: 0 };
  let attempted = 0;
  /** Resemblances a second reader could have been asked about: not one whose entry or file is gone. */
  let askable = 0;
  let stop = "";
  for (const asset of due) {
    if (attempted >= max) break;
    const reading = asset.reading!;
    const resembles = reading.resembles!;
    const candidates = reviewCandidates(drones, resembles.droneId);
    // The entry is gone or merged away: there is nothing to ask the second reader to confirm.
    if (!candidates.length) continue;
    const bytes = await store.get(asset.id, "original");
    const image = bytes ? await imageForModel(bytes) : null;
    if (!image) continue;

    // A reader other than the one that made the reading; an old reading with no provider is
    // told apart by its model.
    const others = readers.filter((r) =>
      reading.provider ? r.provider !== reading.provider : r.model !== reading.model,
    );
    if (!others.length) continue;
    askable++;

    const prompt = imageReadPrompt(candidates);
    const estimate =
      Math.ceil((IMAGE_READ_SYSTEM.length + prompt.length) / CHARS_PER_TOKEN) + IMAGE_INPUT_TOKENS;
    // The one budget the image loops share. The second opinion comes from another provider than the
    // reading, so a share spent on the account that read does not stop it.
    const spentNow = await outputStop("images", { others: true });
    if (spentNow) {
      stop = spentNow;
      break;
    }
    attempted++;
    const res = await visionCompletion({
      system: IMAGE_READ_SYSTEM,
      prompt,
      images: [{ mime: image.mime, base64: Buffer.from(image.bytes).toString("base64") }],
      json: true,
      purpose: "image_review",
      only: [...new Set(others.map((r) => r.provider))],
    });
    if (!res.ok) {
      if (res.outage) {
        stop = res.loopSpent ? SHARE_SPENT : "the vision providers are unavailable";
        break;
      }
      continue;
    }
    await services.verification.recordUsage(
      "image_review",
      res.usage ?? {
        input: estimate,
        output: Math.ceil(res.content.length / CHARS_PER_TOKEN),
      },
    );
    const provider = res.provider ?? others[0]!.provider;
    // Defensive: `only` already keeps the first reader out.
    if (reading.provider && provider === reading.provider) continue;
    const model =
      res.model ?? readers.find((r) => r.provider === provider)?.model ?? others[0]!.model;
    const draft = readImageReply(res.content, candidates);
    if (!draft) continue;

    const agrees = draft.resembles?.droneId === resembles.droneId;
    // The first reader may have been run again while this one was thinking: its new answer is
    // not the one that was reviewed.
    const fresh = await media.get(asset.id);
    if (!fresh?.reading || fresh.reading.at !== reading.at || fresh.removed) continue;

    const reviewed = { at, provider, model, agrees };
    const next: ImageReading = {
      ...reading,
      resembles: {
        ...resembles,
        reviewed,
        ...(agrees
          ? {}
          : {
              withdrawn: {
                at,
                by: "second reader",
                reason: draft.resembles
                  ? `a second reader (${provider}) named ${draft.resembles.name} instead`
                  : `a second reader (${provider}) saw none of the listed systems`,
              },
            }),
      },
    };
    await media.setReading(asset.id, next);
    report.reviewed++;
    if (agrees) {
      report.kept++;
      continue;
    }
    report.withdrawn++;
    await withdrawalEvent(asset, resembles.name, next, reading, { provider, model });
  }

  if (stop || askable) report.cutShort = report.reviewed === 0;
  report.reason =
    stop ||
    `${report.reviewed} reviewed of ${due.length} waiting (${report.kept} agree, ${report.withdrawn} struck)`;
  return report;
}

async function withdrawalEvent(
  asset: MediaAsset,
  name: string,
  next: ImageReading,
  before: ImageReading,
  second: { provider: string; model: string },
) {
  await recordAutonomyEvent({
    action: "image_resemblance_withdrawn",
    actor: "media:review",
    actorKind: "ai",
    targetCollection: "media",
    targetId: asset.id,
    category: "image_resemblance",
    verdict: "withdrawn",
    before: {
      resembles: before.resembles,
      reader: { provider: before.provider, model: before.model },
    },
    after: { resembles: next.resembles, reader: second },
    reason:
      `Only a displayed say-so was taken down, nothing was applied to the catalogue: the picture is no longer shown as resembling ${name}. ${next.resembles?.withdrawn?.reason ?? ""}`.trim(),
    reversible: true,
  });
}
