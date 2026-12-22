import {
  applyKeyMapping,
  foldKeyMapping,
  keyMayReturn,
  keyWithdrawals,
  recentKeyVetoes,
  specKeyCap,
  withdrawnOnItsData,
} from "@/entities/drone/spec-key-healing";
import {
  KEYS_PER_REVIEW,
  MAX_MAPPED_PER_REVIEW,
  checkKeyProposals,
  choosableMeasurements,
  confirmPrompt,
  foldable,
  keyReviewPrompt,
  nextReviewKeys,
  pendingSynonyms,
  readConfirmReply,
  readKeyReply,
  type SynonymVote,
} from "@/entities/drone/spec-key-review";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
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
 * reversible row mapping the spelling loop writes, with a ledger event for each. Words the key adds
 * beyond the measurement stay a scope, so the figure is kept apart.
 *
 * A key the reader called the measurement itself ("service_ceiling" for max altitude) is put to a
 * different reader on a later run. When both say so and no entry holds the key and the plain
 * measurement with different figures, the scope is dropped and the key folds in. The re-check
 * (runSpecKeyHealing) reads the same gates on every pass and withdraws a mapping the data stops
 * supporting, so a wrong reading is corrected without a person. The loop cap, read from its own
 * ledger, pauses it when its mappings keep being withdrawn and restarts it at one a week later.
 *
 * At most two calls a run, inside the daily token ceiling shared with the other readers.
 */

export interface SpecKeyReviewReport {
  ran: boolean;
  reason: string;
  asked: number;
  mapped: string[];
  /** Keys a second reader confirmed and that were folded into the plain measurement. */
  folded: string[];
  rejected: number;
  tokens: { input: number; output: number };
}

const none = (ran: boolean, reason: string): SpecKeyReviewReport => ({
  ran,
  reason,
  asked: 0,
  mapped: [],
  folded: [],
  rejected: 0,
  tokens: { input: 0, output: 0 },
});

interface Ledgered {
  asked: Map<string, number>;
  votes: SynonymVote[];
  answered: Set<string>;
  withdrawals: ReturnType<typeof keyWithdrawals>;
}

/** What earlier runs recorded: keys asked (with claim count), first readers' synonym votes, keys a second reader ruled on. Read by kind, newest first. */
async function readLedger(): Promise<Ledgered> {
  // By kind, not the newest of everything: the memory must outlast a busy ledger.
  const events = await serverServices().ledger.byActions(
    ["spec_keys_reviewed", "spec_key_mapped", "spec_key_unmapped"],
    2000,
  );
  const out: Ledgered = {
    asked: new Map(),
    votes: [],
    answered: new Set(),
    withdrawals: keyWithdrawals(events),
  };
  // A key whose newest mapping event is a withdrawal its own data did not cause, with no review
  // since, is asked again at the same size. One taken back on its data waits for more claims than
  // it ever rested on (`withdrawals`): on the same data it would be mapped and taken back again.
  const askedSince = new Set<string>();
  const settled = new Set<string>();
  const reask = new Set<string>();
  for (const e of events) {
    if (e.action === "spec_keys_reviewed") {
      const after = (e.after ?? {}) as { asked?: Record<string, number> };
      for (const k of Object.keys(after.asked ?? {})) askedSince.add(k);
      continue;
    }
    if (settled.has(e.targetId)) continue;
    settled.add(e.targetId);
    if (e.action === "spec_key_unmapped" && !withdrawnOnItsData(e) && !askedSince.has(e.targetId))
      reask.add(e.targetId);
  }
  for (const e of events) {
    if (e.action !== "spec_keys_reviewed") continue;
    const after = (e.after ?? {}) as {
      asked?: Record<string, number>;
      synonyms?: Record<string, { semantic: string; by: string }>;
      confirmed?: Record<string, boolean>;
    };
    for (const [k, n] of Object.entries(after.asked ?? {}))
      out.asked.set(k, Math.max(out.asked.get(k) ?? 0, n));
    for (const [key, v] of Object.entries(after.synonyms ?? {}))
      out.votes.push({ key, semantic: v.semantic, by: v.by });
    for (const k of Object.keys(after.confirmed ?? {})) out.answered.add(k);
  }
  for (const k of reask) out.asked.delete(k);
  return out;
}

type Option = ReturnType<typeof readerOptions>[number];

/** One call to the first reader that answers, within the daily ceiling. */
async function callReader(
  options: readonly Option[],
  system: string,
  prompt: string,
): Promise<
  | { ok: true; content: string; by: string; tokens: { input: number; output: number } }
  | { ok: false; reason: string }
> {
  const estimate = Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN);
  const used = await usedToday();
  if (used.input + estimate > CEILING.input || used.output + OUTPUT_RESERVE > CEILING.output)
    return { ok: false, reason: "daily token ceiling reached" };
  let reader: Option | undefined;
  let res: Awaited<ReturnType<typeof ask>> = { ok: false, outage: false };
  for (const option of options) {
    reader = option;
    res = await ask(option, system, prompt, "spec_key");
    if (res.ok) break;
  }
  if (!reader) return { ok: false, reason: "no reader configured" };
  if (!res.ok)
    return {
      ok: false,
      reason: `${res.outage ? "provider outage" : "no reader answered"}${res.error ? `: ${res.error.slice(0, 160)}` : ""}`,
    };
  const tokens = res.usage ?? {
    input: estimate,
    output: Math.ceil(res.content.length / CHARS_PER_TOKEN),
  };
  await recordUsage(REVIEW_PURPOSE, tokens);
  return { ok: true, content: res.content, by: `${reader.provider}/${reader.model}`, tokens };
}

export async function runSpecKeyReview(opts: { now?: Date } = {}): Promise<SpecKeyReviewReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("spec_key_review")) return none(false, "switched off");
  if (!services.backend.capabilities.sql) return none(false, "no database configured");
  const options = readerOptions();
  if (!options.length) return none(false, "no AI provider configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const loop = await readLoopCap(
    "identity:spec-key-review",
    ["spec_key_mapped"],
    MAX_MAPPED_PER_REVIEW,
    now,
  );

  const ledger = await readLedger();

  const drones = new LocalDroneRepository();
  await drones.attach(await services.backend.documents());
  const failures: string[] = [];
  const off = drones.onStorageError((m) => failures.push(m));
  const report = none(true, "ok");
  const decisions: Parameters<typeof recordAutonomyEvent>[0][] = [];
  const runEvent = {
    asked: {} as Record<string, number>,
    synonyms: {} as Record<string, { semantic: string; by: string }>,
    confirmed: {} as Record<string, boolean>,
    rejected: [] as string[],
  };
  const spend = (t: { input: number; output: number }) => {
    report.tokens.input += t.input;
    report.tokens.output += t.output;
  };
  try {
    const catalog = drones.list();
    // The loop cap (its own ledger) and analysts' recent undos decide how much it may map. A
    // paused loop does not ask either: what it could not apply would be asked again next run.
    const { cap: mappedCap, reason } = specKeyCap(loop, recentKeyVetoes(catalog, now));
    if (mappedCap === 0) return none(false, `asking paused: ${reason}`);

    // 1. A second reader rules on keys the first called the measurement itself.
    const pending = pendingSynonyms(catalog, ledger.votes, ledger.answered).slice(0, 10);
    const second = options.find((o) => pending.some((p) => p.by !== `${o.provider}/${o.model}`));
    const askable = second
      ? pending.filter((p) => p.by !== `${second.provider}/${second.model}`)
      : [];
    if (second && askable.length) {
      const q = confirmPrompt(askable, catalog);
      const r = await callReader([second], q.system, q.prompt);
      if (r.ok) {
        spend(r.tokens);
        const answers = readConfirmReply(parseModelJson(r.content));
        const agreed: SynonymVote[] = [];
        for (const v of askable) {
          const same = answers.get(v.key);
          if (same === undefined) continue;
          runEvent.confirmed[v.key] = same;
          if (same) agreed.push(v);
        }
        const { fold, refused } = foldable(agreed, catalog);
        for (const x of refused) runEvent.rejected.push(`${x.key}: ${x.reason}`);
        for (const v of fold) {
          let touched = 0;
          for (const d of drones.list()) {
            const next = foldKeyMapping(d, v.key, `${v.by}+${r.by}`);
            if (!next) continue;
            drones.upsert(next);
            touched++;
          }
          if (!touched) continue;
          report.folded.push(v.key);
          decisions.push({
            action: "spec_key_mapped",
            actor: `spec-keys:review · ${r.by}`,
            actorKind: "ai",
            targetCollection: "spec_keys",
            targetId: v.key,
            category: "spec_key:auto",
            before: { semantic: v.semantic, scoped: true },
            after: { semantic: v.semantic, scope: null, plain: true },
            reason: `${v.by} and ${r.by} both read "${v.key}" as ${v.semantic} itself, and no entry holds it and the plain measurement with different figures: folded in, scope dropped`,
            reversible: true,
          });
        }
      } else report.reason = r.reason;
    }

    // 2. A model reads the next unmapped keys; the data gate decides.
    const keys = nextReviewKeys(catalog, ledger.asked, KEYS_PER_REVIEW, (key, claims) =>
      keyMayReturn(ledger.withdrawals, key, claims, now),
    );
    if (keys.length) {
      const q = keyReviewPrompt(keys, choosableMeasurements(catalog));
      const r = await callReader(options, q.system, q.prompt);
      if (!r.ok) report.reason = r.reason;
      else {
        spend(r.tokens);
        const checked = checkKeyProposals(readKeyReply(parseModelJson(r.content)), keys, catalog);
        report.asked = keys.length;
        report.rejected = checked.rejected.length;
        for (const x of checked.rejected.slice(0, 20))
          runEvent.rejected.push(`${x.key}: ${x.reason}`);
        const held = new Set<string>();
        for (const c of checked.accepted) {
          if (report.mapped.length >= mappedCap) {
            held.add(c.key);
            continue;
          }
          let touched = 0;
          for (const d of drones.list()) {
            const next = applyKeyMapping(d, c.key, c.semantic, {
              at,
              variantOf: c.semantic,
              claims: c.claims,
              entries: c.entries,
              by: r.by,
              ...(c.scope ? { scope: c.scope } : {}),
            });
            if (!next) continue;
            drones.upsert(next);
            touched++;
          }
          if (!touched) continue;
          report.mapped.push(c.key);
          if (c.synonym) runEvent.synonyms[c.key] = { semantic: c.semantic, by: r.by };
          decisions.push({
            action: "spec_key_mapped",
            actor: `spec-keys:review · ${r.by}`,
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
            reason: `${r.by} read "${c.key}" as ${c.semantic}${c.scope ? ` scoped to "${c.scope}"` : ""}; the data bears it out: ${c.claims} claims on ${c.entries} entr${c.entries === 1 ? "y" : "ies"}, units agree, the measurement is named`,
            reversible: true,
          });
        }
        // A key the gate passed but the cap held back is not recorded: it is asked again.
        for (const k of keys) if (!held.has(k.key)) runEvent.asked[k.key] = k.claims;
      }
    } else if (!report.folded.length && !Object.keys(runEvent.confirmed).length)
      return none(true, "nothing due");

    await drones.flush();
    if (failures.length) return { ...report, ran: false, reason: `write failed: ${failures[0]}` };

    for (const e of decisions) await recordAutonomyEvent(e);
    if (Object.keys(runEvent.asked).length || Object.keys(runEvent.confirmed).length)
      await recordAutonomyEvent({
        action: "spec_keys_reviewed",
        actor: "spec-keys:review",
        actorKind: "ai",
        targetCollection: "spec_keys",
        targetId: "catalogue",
        category: "spec_key:review",
        after: runEvent,
        reason: `asked about ${report.asked} key(s): ${report.mapped.length} mapped, ${report.rejected} failed the data gate; ${Object.keys(runEvent.confirmed).length} synonym(s) put to a second reader, ${report.folded.length} folded in`,
        reversible: false,
      });
    return report;
  } finally {
    off();
  }
}
