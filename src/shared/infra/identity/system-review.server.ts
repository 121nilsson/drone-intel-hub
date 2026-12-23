import { aliasView, intakeAliasClaims } from "@/entities/drone/alias-claims";
import { buildConflictMap } from "@/entities/drone/alias-claims";
import { catalogNames } from "@/entities/drone/catalog-names";
import {
  checkedProposals,
  claimCount,
  excerptsFor,
  nextReviewTarget,
  readReviewReply,
  reviewPrompt,
  similarlyNamed,
  type ReviewPost,
} from "@/entities/drone/system-review";
import { tensionQueue, tensionScores } from "@/entities/drone/tension";
import type { Drone, IdentityReview } from "@/entities/drone/types";
import { parseModelJson } from "@/shared/infra/model-json";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { catalogueOf } from "@/shared/infra/catalog-view";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import {
  CHARS_PER_TOKEN,
  ask,
  readerOptions,
  recordUsage,
} from "@/shared/infra/verification/entailment.server";
import { outputStop } from "@/shared/infra/loop-budget.server";

/**
 * One system read through everything the archive says about it, by a model, every few minutes.
 * The model proposes; it decides nothing. An alias it finds becomes an ordinary candidate with the
 * quote that states it, and the evidence gate (alias-promotion.server.ts) approves it only when
 * independent reports tie it to the system. A name it invents has no quote in the post and is
 * dropped here. Its relation proposals (variant, family, same system) are kept on the entry with
 * their quotes for the relation loop.
 *
 * Bounded: one call per run, the report text capped (REVIEW_BUDGET_CHARS), the daily token ceiling
 * shared with the second reader, and a system is not read again for two weeks unless it gained
 * claims. A system no reader could answer about waits a day. The reader is a model that extracted
 * none of the system's claims.
 */

/** Names whose posts are read: the entry's own, its verified aliases, at most this many. */
const NAMES_READ = 5;
const POSTS_PER_NAME = 120;
/** The purpose its tokens are counted under, which the daily ceiling covers. */
export const REVIEW_PURPOSE = "identity";

export interface SystemReviewReport {
  ran: boolean;
  reason: string;
  droneId?: string;
  posts: number;
  aliases: number;
  relations: number;
  tokens: { input: number; output: number };
}

const none = (ran: boolean, reason: string): SystemReviewReport => ({
  ran,
  reason,
  posts: 0,
  aliases: 0,
  relations: 0,
  tokens: { input: 0, output: 0 },
});

export async function runSystemReview(opts: { now?: Date } = {}): Promise<SystemReviewReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("identity_review")) return none(false, "switched off");
  if (!services.backend.capabilities.sql) return none(false, "no database configured");
  const options = readerOptions();
  if (!options.length) return none(false, "no AI provider configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();

  const drones = new LocalDroneRepository();
  await drones.attach(await services.backend.documents());
  const failures: string[] = [];
  const off = drones.onStorageError((m) => failures.push(m));
  try {
    const catalog = catalogueOf(drones);
    const tension = tensionScores(tensionQueue(drones.list(), catalog));
    const target = nextReviewTarget(catalog, now.getTime(), tension);
    if (!target) return none(true, "nothing due");

    const names = [...new Set([...catalogNames(target), ...aliasView(target)])].slice(
      0,
      NAMES_READ,
    );
    const rows = new Map<string, ReviewPost>();
    for (const name of names)
      for (const r of await services.verification.postsMentioning(name, POSTS_PER_NAME))
        if (r.text && !rows.has(r.id))
          rows.set(r.id, { id: r.id, outlet: r.sourceName ?? "", text: r.text });
    const posts = [...rows.values()];
    const excerpts = excerptsFor(posts, names);

    const stamp = (review: Pick<Drone, "identityReview" | "identityReviewFailedAt">) => {
      const edit = (d: Drone): Drone => ({ ...d, ...review });
      // The catalogue was read before the calls, which take minutes: another loop may have written.
      drones.upsert(edit(drones.get(target.id) ?? target), edit);
    };
    // Nothing to read is an answer too: the system is not picked again until it gains something.
    if (!excerpts.length) {
      stamp({
        identityReview: { at, claims: claimCount(target), posts: 0, aliases: 0, relations: [] },
        identityReviewFailedAt: undefined,
      });
      await drones.flush();
      return { ...none(true, `${target.name}: no report names it`), droneId: target.id };
    }

    const { system, prompt } = reviewPrompt(target, similarlyNamed(target, catalog), excerpts);
    const estimate = Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN);
    const stop = await outputStop("identity", { others: true });
    if (stop) return none(false, stop);

    const extractors = new Set(
      target.specs.flatMap((s) => s.claims.flatMap((c) => (c.model ? [c.model] : []))),
    );
    // The reader's independence does not matter here: nothing it says is believed until the quote
    // is found in the post (checkedProposals) and the alias passes the evidence gate. So any reader
    // will do, one that did not extract the system's claims first, and the next when one fails.
    const ordered = [
      ...options.filter((o) => !extractors.has(o.model)),
      ...options.filter((o) => extractors.has(o.model)),
    ];
    let reader: (typeof ordered)[number] | undefined;
    let res: Awaited<ReturnType<typeof ask>> = { ok: false, outage: false };
    /**
     * Why a reader that took the question gave no answer. A refused or rejected call (rate limit,
     * budget, unknown model, too large for that provider) says nothing about the system.
     */
    let failed: string | undefined;
    for (const option of ordered) {
      reader = option;
      res = await ask(option, system, prompt, "identity");
      if (res.ok) break;
      if (res.unanswered) failed = res.error ?? "no reason given";
    }
    if (!reader) return none(false, "no reader configured");
    if (!res.ok) {
      if (failed === undefined)
        return none(
          false,
          `${res.outage ? "provider outage" : "no reader took it"}${res.error ? `: ${res.error.slice(0, 160)}` : ""}`,
        );
      stamp({ identityReviewFailedAt: at });
      await drones.flush();
      const reason = `${target.name} waits a day, no reader answered: ${failed.slice(0, 160)}`;
      return {
        ...none(false, failures.length ? `write failed: ${failures[0]}` : reason),
        droneId: target.id,
      };
    }
    const spent = res.usage ?? {
      input: estimate,
      output: Math.ceil(res.content.length / CHARS_PER_TOKEN),
    };
    await recordUsage(REVIEW_PURPOSE, spent);

    const checked = checkedProposals(
      readReviewReply(parseModelJson(res.content)),
      posts,
      target,
      catalog,
    );
    const conflicts = buildConflictMap(catalog, target.id);
    const source = `AI review · ${reader.provider} · `;
    const withAliases = (d: Drone) =>
      checked.aliases.reduce(
        (next, a) =>
          intakeAliasClaims(next, [a.alias], {
            at,
            source: source + (rows.get(a.postId)?.outlet ?? a.postId),
            sourceId: a.postId,
            evidence: a.quote,
            conflicts,
          }),
        d,
      );
    const review: IdentityReview = {
      at,
      claims: claimCount(target),
      posts: posts.length,
      aliases: checked.aliases.length,
      relations: checked.relations,
    };
    const edit = (d: Drone): Drone => ({
      ...withAliases(d),
      identityReview: review,
      identityReviewFailedAt: undefined,
      updatedAt: at,
    });
    drones.upsert(edit(drones.get(target.id) ?? target), edit);
    await drones.flush();
    if (failures.length)
      return { ...none(false, `write failed: ${failures[0]}`), droneId: target.id, tokens: spent };

    await recordAutonomyEvent({
      action: "system_reviewed",
      actor: `identity:review · ${reader.provider}/${reader.model}`,
      actorKind: "ai",
      targetCollection: "drones",
      targetId: target.id,
      category: "identity:review",
      before: { reviewedAt: target.identityReview?.at ?? null },
      after: {
        posts: posts.length,
        aliasCandidates: checked.aliases.map((a) => a.alias),
        relations: checked.relations.map((r) => `${r.kind}:${r.other}`),
      },
      reason: `${target.name}: read ${excerpts.length} report passage(s); ${checked.aliases.length} alias candidate(s) and ${checked.relations.length} relation(s) with a verbatim quote`,
      reversible: true,
    });
    return {
      ran: true,
      reason: `${target.name}: ok`,
      droneId: target.id,
      posts: posts.length,
      aliases: checked.aliases.length,
      relations: checked.relations.length,
      tokens: spent,
    };
  } finally {
    off();
  }
}
