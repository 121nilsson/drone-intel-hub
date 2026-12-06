import { applyKeyMapping, keyMappingTally } from "@/entities/drone/spec-key-healing";
import {
  MAX_MAPPED_PER_REVIEW,
  checkKeyProposals,
  choosableMeasurements,
  keyReviewPrompt,
  nextReviewKeys,
  readKeyReply,
} from "@/entities/drone/spec-key-review";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { trustState } from "@/shared/infra/ingest/earned-trust";
import { parseModelJson } from "@/shared/infra/model-json";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import {
  CEILING,
  CHARS_PER_TOKEN,
  OUTPUT_RESERVE,
  ask,
  readerOptions,
  recordUsage,
  usedToday,
} from "@/shared/infra/verification/entailment.server";
import { REVIEW_PURPOSE } from "./system-review.server";

/**
 * A model reads a batch of spec keys nothing maps yet and says which measurement each is. The
 * answer is a proposal: it is applied only when the data bears it out (modelMappingFit: the claims
 * carry the measurement's unit and the key or the quotes name it), at most five a run, as the same
 * reversible row mapping the spelling loop writes, with a ledger event for each. The spelling
 * loop's re-check (runSpecKeyHealing) reads the same gate on every pass and withdraws a mapping the
 * data stops supporting, so a wrong reading is corrected without a person. Trust is the system's
 * own: when its mappings keep being withdrawn it stops asking.
 *
 * One call per run, inside the daily token ceiling shared with the other readers.
 */

export interface SpecKeyReviewReport {
  ran: boolean;
  reason: string;
  asked: number;
  mapped: string[];
  rejected: number;
  tokens: { input: number; output: number };
}

const none = (ran: boolean, reason: string): SpecKeyReviewReport => ({
  ran,
  reason,
  asked: 0,
  mapped: [],
  rejected: 0,
  tokens: { input: 0, output: 0 },
});

/** Keys asked about before, with the claim count then, read back from the ledger. */
async function askedBefore(): Promise<{
  asked: Map<string, number>;
  events: { action: string; targetId: string }[];
}> {
  const events = await serverServices().ledger.recent(500);
  const asked = new Map<string, number>();
  for (const e of events) {
    if (e.action !== "spec_keys_reviewed") continue;
    const list = (e.after as { asked?: Record<string, number> } | undefined)?.asked ?? {};
    for (const [k, n] of Object.entries(list)) asked.set(k, Math.max(asked.get(k) ?? 0, n));
  }
  return { asked, events };
}

export async function runSpecKeyReview(opts: { now?: Date } = {}): Promise<SpecKeyReviewReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("spec_key_review")) return none(false, "switched off");
  if (!services.backend.capabilities.sql) return none(false, "no database configured");
  const options = readerOptions();
  if (!options.length) return none(false, "no AI provider configured");
  const at = (opts.now ?? new Date()).toISOString();

  const { asked, events } = await askedBefore();
  if (trustState(keyMappingTally(events)) === "distrusted")
    return none(false, "own mappings keep being withdrawn: asking paused");

  const drones = new LocalDroneRepository();
  await drones.attach(await services.backend.documents());
  const failures: string[] = [];
  const off = drones.onStorageError((m) => failures.push(m));
  try {
    const catalog = drones.list();
    const keys = nextReviewKeys(catalog, asked);
    if (!keys.length) return none(true, "nothing due");
    const { system, prompt } = keyReviewPrompt(keys, choosableMeasurements(catalog));
    const estimate = Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN);
    const used = await usedToday();
    if (used.input + estimate > CEILING.input || used.output + OUTPUT_RESERVE > CEILING.output)
      return none(false, "daily token ceiling reached");

    // Whoever answers is believed only as far as the data gate allows, so any reader will do.
    let reader: (typeof options)[number] | undefined;
    let res: Awaited<ReturnType<typeof ask>> = { ok: false, outage: false };
    for (const option of options) {
      reader = option;
      res = await ask(option, system, prompt);
      if (res.ok) break;
    }
    if (!reader) return none(false, "no reader configured");
    if (!res.ok)
      return none(
        false,
        `${res.outage ? "provider outage" : "no reader answered"}${res.error ? `: ${res.error.slice(0, 160)}` : ""}`,
      );
    const spent = res.usage ?? {
      input: estimate,
      output: Math.ceil(res.content.length / CHARS_PER_TOKEN),
    };
    await recordUsage(REVIEW_PURPOSE, spent);

    const checked = checkKeyProposals(readKeyReply(parseModelJson(res.content)), keys, catalog);
    const by = `${reader.provider}/${reader.model}`;
    const report: SpecKeyReviewReport = {
      ran: true,
      reason: "ok",
      asked: keys.length,
      mapped: [],
      rejected: checked.rejected.length,
      tokens: spent,
    };
    const mappedEvents: Parameters<typeof recordAutonomyEvent>[0][] = [];
    for (const c of checked.accepted) {
      if (report.mapped.length >= MAX_MAPPED_PER_REVIEW) break;
      let touched = 0;
      for (const d of drones.list()) {
        const next = applyKeyMapping(d, c.key, c.semantic, {
          at,
          variantOf: c.semantic,
          claims: c.claims,
          entries: c.entries,
          by,
          ...(c.scope ? { scope: c.scope } : {}),
        });
        if (!next) continue;
        drones.upsert(next);
        touched++;
      }
      if (!touched) continue;
      report.mapped.push(c.key);
      mappedEvents.push({
        action: "spec_key_mapped",
        actor: `spec-keys:review · ${by}`,
        actorKind: "ai",
        targetCollection: "spec_keys",
        targetId: c.key,
        category: "spec_key:auto",
        before: { semantic: null },
        after: {
          semantic: c.semantic,
          ...(c.scope ? { scope: c.scope } : {}),
          support: { claims: c.claims, entries: c.entries },
        },
        reason: `${by} read "${c.key}" as ${c.semantic}${c.scope ? ` scoped to "${c.scope}"` : ""}; the data bears it out: ${c.claims} claims on ${c.entries} entr${c.entries === 1 ? "y" : "ies"}, units agree, the measurement is named`,
        reversible: true,
      });
    }
    await drones.flush();
    if (failures.length) return { ...none(false, `write failed: ${failures[0]}`), tokens: spent };

    for (const e of mappedEvents) await recordAutonomyEvent(e);
    await recordAutonomyEvent({
      action: "spec_keys_reviewed",
      actor: `spec-keys:review · ${by}`,
      actorKind: "ai",
      targetCollection: "spec_keys",
      targetId: "catalogue",
      category: "spec_key:review",
      after: {
        // A key the gate passed but the cap held back is not recorded: it is asked about again.
        asked: Object.fromEntries(
          keys
            .filter(
              (k) =>
                !checked.accepted.some((a) => a.key === k.key) || report.mapped.includes(k.key),
            )
            .map((k) => [k.key, k.claims]),
        ),
        mapped: report.mapped,
        rejected: checked.rejected.slice(0, 20).map((r) => `${r.key}: ${r.reason}`),
      },
      reason: `asked about ${keys.length} key(s); ${report.mapped.length} mapped, ${checked.rejected.length} failed the data gate`,
      reversible: false,
    });
    return report;
  } finally {
    off();
  }
}
