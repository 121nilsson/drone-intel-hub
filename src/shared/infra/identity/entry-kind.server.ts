import type { ReaderOption } from "@/entities/drone/entailment";
import { recentReports, REPORTED_WINDOW_MS } from "@/entities/drone/collection-gaps";
import { reportsSignature } from "@/entities/drone/duplicate-jury";
import {
  addKindAnswer,
  ENTRY_KIND_ACTOR,
  ENTRY_KINDS,
  entryKindPrompt,
  KIND_QUESTIONS_MOST,
  kindCase,
  kindControlNames,
  kindControlsEnough,
  kindReadIsFresh,
  kindStanding,
  kindVerdict,
  mayReadKind,
  readBasisFailure,
  readBasisOf,
  readKindReply,
  readRetireBlock,
  withReadScope,
  type EntryKind,
  type KindPost,
  type KindReading,
  type KindStanding,
  type KindTally,
} from "@/entities/drone/entry-kind";
import { withRetirement } from "@/entities/drone/entry-retirement";
import { headlineMeasures } from "@/entities/drone/headline-count";
import { catalogueView } from "@/entities/drone/identity-group";
import {
  JURY_CONTROL_BUDGET,
  JURY_MIN_CONTROLS,
  JURY_WINDOW_MS,
  modelFamily,
} from "@/entities/drone/identity-jury";
import { SCOPE_AUTO_CATEGORY, SCOPE_LABEL, scopeNames } from "@/entities/drone/scope-class";
import type { Candidate, Drone, EntryKindRead, KindBasis } from "@/entities/drone/types";
import { SHARE_SPENT } from "@/entities/ops/loop-shares";
import type { EntryKindStatus } from "@/shared/contracts/entry-kind";
import { DocumentConflictError } from "@/shared/contracts/store";
import type { AutonomyEvent, LedgerJson } from "@/shared/contracts/verification";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { switchOn } from "@/shared/infra/autonomy/stored-switches.server";
import { outputStop } from "@/shared/infra/loop-budget.server";
import { parseModelJson } from "@/shared/infra/model-json";
import { serverServices } from "@/shared/infra/server-services.server";
import { ask, CHARS_PER_TOKEN, recordUsage } from "@/shared/infra/verification/entailment.server";
import { juryReaders, readerKey } from "./jury.server";
import { entryRetiredEvent } from "./retire-promotion.server";
import { scopeUnappliedEvent } from "./scope-promotion.server";
import { decisionWithdrawal, type DecisionRef } from "./withdraw-decision.server";

/**
 * What each entry is, read by two models from different families (entities/drone/entry-kind.ts):
 * the scope of an entry whose reports are too few for the rule that counts sources
 * (scope-promotion.server.ts), or that it is no system at all. The owner opened this question to
 * models on 2026-12-25; with the duplicate jury it is one of two places where a reading lets a loop
 * act, and only because:
 * - a reader counts for an answer only while its errors with that answer, on names whose kind
 *   Wikidata gives, are proven under the jury's budget; until both do, the run asks known names and
 *   decides nothing;
 * - both must give the same answer, each with a sentence that is in a report and names the entry,
 *   and only reports filed under the entry are shown: another thing may bear the same name;
 * - a scope files nothing, and a retired entry keeps everything and is only left out of the
 *   catalogue; one with a figure that counts, or a protection, is never retired here;
 * - every decision is a ledger event under this actor, with a cap from this loop's own record, and
 *   is withdrawn when a reader is wrong with that answer too often or a quoted report is gone;
 * - an analyst's scope or restore is final, and counts as a reversal of this loop.
 */

export const MAX_READ_SCOPES_PER_RUN = 20;
export const MAX_READ_RETIREMENTS_PER_RUN = 3;
/** Entries asked about in one run, and entries whose reports are fetched to find those. */
export const KIND_ENTRIES_PER_RUN = 25;
const KIND_EXAMINE = 80;
export const KIND_CONTROLS_PER_RUN = 48;
/** Questions in a row that a reader leaves unanswered before the run stops asking. */
const MAX_UNANSWERED = 3;
/** Decisions taken back in one run because a reader is wrong too often; the rest wait their turn. */
const MAX_READER_WITHDRAWALS = 20;
const POSTS_PER_NAME = 50;
const RUNS_READ = 500;

export interface EntryKindReport {
  ran: boolean;
  reason: string;
  readers: string[];
  controls: number;
  read: number;
  scoped: string[];
  retired: string[];
  /** Entries both readers agreed about that were left as they were, and why. */
  kept: number;
  rested: number;
  noReports: number;
  withdrawn: string[];
  standing: Record<string, Record<EntryKind, KindStanding>>;
}

const skipped = (reason: string): EntryKindReport => ({
  ran: false,
  reason,
  readers: [],
  controls: 0,
  read: 0,
  scoped: [],
  retired: [],
  kept: 0,
  rested: 0,
  noReports: 0,
  withdrawn: [],
  standing: {},
});

type Post = KindPost & { contentHash: string | null };

/** Reports as a reader may see them: none that is flagged as an instruction. */
const showable = (found: readonly VerificationPostRow[]): Post[] =>
  found
    .filter((r) => !r.injectionSuspect || r.injectionCleared)
    .map((r) => ({ id: r.id, text: r.text, contentHash: r.contentHash }));

interface RunRecord {
  /** Per reader, its answers on the known names. */
  controls: Record<string, KindTally>;
  /** The known names asked, each with its report: the same question twice is one answer. */
  asked: string[];
  /**
   * The wrong answers, to see what a reader gets wrong. A name is never taken out for it: a known
   * answer is corrected from its Wikidata item only (entry-kind-answers.ts).
   */
  wrong: { name: string; postId: string; expect: EntryKind; reader: string; answer: string }[];
}

/** What the runs inside the window recorded: each reader's answers, and the questions asked. */
async function readKindTallies(now: Date) {
  const since = now.getTime() - JURY_WINDOW_MS;
  const tallies = new Map<string, KindTally>();
  const asked = new Set<string>();
  const runs = await serverServices().ledger.byActions(["entry_kind_run"], RUNS_READ);
  for (const e of runs) {
    if (Date.parse(e.at) < since) continue;
    const r = (e.after ?? {}) as unknown as Partial<RunRecord>;
    for (const k of r.asked ?? []) asked.add(k);
    for (const [reader, t] of Object.entries(r.controls ?? {})) {
      const sum: KindTally = { ...tallies.get(reader) };
      for (const kind of ENTRY_KINDS) {
        const add = t[kind];
        if (!add) continue;
        const was = sum[kind] ?? { decided: 0, errors: 0 };
        sum[kind] = { decided: was.decided + add.decided, errors: was.errors + add.errors };
      }
      tallies.set(reader, sum);
    }
  }
  return { tallies, asked, lastRun: runs[0] };
}

const standingOf = (
  readers: readonly string[],
  tallies: ReadonlyMap<string, KindTally>,
): EntryKindReport["standing"] =>
  Object.fromEntries(
    readers.map((r) => [
      r,
      Object.fromEntries(
        ENTRY_KINDS.map((k) => [k, kindStanding(tallies.get(r) ?? {}, k)]),
      ) as Record<EntryKind, KindStanding>,
    ]),
  );

/** Both readers' answers about one name, asked at the same time. `stop` ends the run. */
async function askKind(
  readers: readonly ReaderOption[],
  name: string,
  posts: readonly KindPost[],
): Promise<{ answers: Map<string, KindReading> } | { stop: string }> {
  const { system, prompt } = entryKindPrompt(name, posts);
  const estimate = Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN);
  const stop = await outputStop("readers");
  if (stop) return { stop };
  const replies = await Promise.all(readers.map((r) => ask(r, system, prompt, "jury", true)));
  const answers = new Map<string, KindReading>();
  for (const [i, res] of replies.entries()) {
    if (!res.ok) {
      // Half an answer must not count as having read the entry.
      if (res.loopSpent) return { stop: SHARE_SPENT };
      if (!res.outage) await recordUsage("jury", { input: estimate, output: 0 });
      continue;
    }
    await recordUsage(
      "jury",
      res.usage ?? { input: estimate, output: Math.ceil(res.content.length / CHARS_PER_TOKEN) },
    );
    answers.set(readerKey(readers[i]!), readKindReply(parseModelJson(res.content), [name], posts));
  }
  return { answers };
}

export async function runEntryKind(
  opts: { now?: Date; maxEntries?: number; maxControls?: number } = {},
): Promise<EntryKindReport> {
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const documents = await services.backend.documents();
  const rows = new Map<string, { doc: Drone; rev: number }>();
  for (const r of (await documents.load("drones")) ?? []) rows.set(r.doc.id, r);
  const stored = () => [...rows.values()].map((r) => r.doc);
  const report: EntryKindReport = { ...skipped("ok"), ran: true };
  const { tallies, asked } = await readKindTallies(now);
  const withdrawer = decisionWithdrawal(documents, rows, at, ENTRY_KIND_ACTOR);
  const save = withdrawer.save;

  // 1. Take back what no longer holds. No model is asked, so it runs before they are looked for.
  // An analyst's reversal is owed its event also while the loop is off.
  await settleAnalystScopes();
  if (!(await switchOn("identity_kind"))) return skipped("switched off");
  await withdrawWhatFails();

  const readers = juryReaders();
  if (!readers) {
    report.reason = "needs two AI readers from different model families";
    return report;
  }
  report.readers = readers.map(readerKey);
  const thisRun: RunRecord = { controls: {}, asked: [], wrong: [] };
  const outcomes: Record<string, string> = {};
  let stop = "";
  let silent = 0;
  const controlPosts = new Map<string, Post[]>();

  // 2. Names whose kind is known, first, so this run's answers count towards its own decisions.
  await askControls();
  report.standing = standingOf(report.readers, tallies);
  const votes = (k: EntryKind) => report.readers.every((r) => report.standing[r]![k].votes);
  if (!stop && !ENTRY_KINDS.some(votes))
    report.reason = "measuring only: the readers have not both earned a vote for any answer";
  else {
    // 3. The entries.
    if (!stop) await readEntries();
    report.reason = stop || "ok";
  }

  await recordAutonomyEvent({
    action: "entry_kind_run",
    actor: ENTRY_KIND_ACTOR,
    actorKind: "system",
    targetCollection: "drones",
    targetId: "catalogue",
    verdict: report.scoped.length + report.retired.length ? "acted" : "kept",
    after: {
      readers: report.readers,
      ...thisRun,
      standing: report.standing,
      outcomes,
    } as unknown as LedgerJson,
    reason: `${report.read} entr${report.read === 1 ? "y" : "ies"} read, ${report.scoped.length} scoped, ${report.retired.length} retired, ${report.kept} kept as they were, ${report.rested} left open; ${report.controls} known name(s) asked; ${report.withdrawn.length} withdrawn; ${report.reason}`,
    reversible: false,
  });
  return report;

  /** An analyst who set another scope reversed this loop: the ledger is owed that event, once. */
  async function settleAnalystScopes() {
    for (const doc of stored()) {
      const auto = doc.scopeAuto;
      if (!auto?.basis || !doc.scopeReview || auto.revokedAt || auto.reversalRecorded) continue;
      // The same scope confirmed is no reversal, and may still be changed later.
      if (doc.scopeReview.scope === auto.scope) continue;
      const next: Drone = {
        ...doc,
        scopeAuto: {
          ...auto,
          reversalRecorded: true,
          revokedAt: doc.scopeReview.at,
          revokedReason: "an analyst set another scope",
        },
      };
      if (!(await save(next))) continue;
      await recordAutonomyEvent({
        ...scopeUnappliedEvent({
          drone: { ...doc, scope: auto.scope },
          actor: "analyst",
          reason: `an analyst set the scope of ${doc.name} to ${doc.scopeReview.scope ?? "none"}; the readers had said ${auto.scope}`,
        }),
        actorKind: "analyst",
      });
    }
  }

  async function withdrawWhatFails() {
    const marked = stored().flatMap((doc) => {
      const mark = readBasisOf(doc);
      return mark ? [{ doc, mark }] : [];
    });
    if (!marked.length) return;
    const ids = [...new Set(marked.flatMap((m) => m.mark.basis.quotes.map((q) => q.postId)))];
    const texts = new Map(
      (await services.verification.postTexts(ids)).flatMap((r) =>
        r.text && r.status !== "irrelevant" ? [[r.id, r.text] as const] : [],
      ),
    );
    const ctx = await retireContext();
    let forReader = 0;
    for (const { doc, mark } of marked) {
      const failed = readBasisFailure(mark, tallies, texts);
      const why =
        failed?.why ?? (mark.kind === "not_a_system" ? readRetireBlock(doc, ctx()) : undefined);
      if (!why) continue;
      if (failed?.by === "reader" && forReader++ >= MAX_READER_WITHDRAWALS) continue;
      const ref: DecisionRef = {
        kind: mark.kind === "not_a_system" ? "retire" : "scope",
        droneId: doc.id,
      };
      if (await withdrawer.withdraw(ref, why)) report.withdrawn.push(doc.id);
    }
  }

  async function retireContext() {
    const candidates: Candidate[] = ((await documents.load("candidates")) ?? []).map((r) => r.doc);
    return () => ({ stored: stored(), candidates, now: now.getTime() });
  }

  /** Whether both answered. Too many in a row that one did not, and the run asks no more. */
  function bothAnswered(answers: ReadonlyMap<string, KindReading>): boolean {
    silent = answers.size < readers!.length ? silent + 1 : 0;
    if (silent >= MAX_UNANSWERED) stop = `a reader left ${silent} questions in a row unanswered`;
    return silent === 0;
  }

  /**
   * One question of each kind at a time, for as long as any answer needs more. A wrong "unmanned"
   * can only come from a name of another kind: asking only the kinds still short of answers would
   * leave out the names that show the errors, and thin them out with easy ones.
   */
  async function askControls() {
    const wanted = opts.maxControls ?? KIND_CONTROLS_PER_RUN;
    const enough = () =>
      asked.size >= KIND_QUESTIONS_MOST ||
      ENTRY_KINDS.every((k) =>
        report.readers.every((r) => kindControlsEnough(tallies.get(r) ?? {}, k)),
      );
    const times = new Map<string, number>();
    for (const key of asked) {
      const name = key.slice(0, key.indexOf("|"));
      times.set(name, (times.get(name) ?? 0) + 1);
    }
    const names = kindControlNames(at.slice(0, 10), times);
    let tried = 0;
    while (!enough()) {
      let ranOut = false;
      for (const expect of ENTRY_KINDS) {
        if (tried >= wanted || stop) return;
        const next = await nextControl(names[expect]);
        if (!next) {
          ranOut = true;
          continue;
        }
        tried++;
        await askControl(next.name, next.post, expect);
      }
      // Without a question of every kind the mix is no longer even.
      if (ranOut) return;
    }
  }

  /** The first name with a report it was not asked with, moved last so that the others come first. */
  async function nextControl(names: string[]): Promise<{ name: string; post: Post } | undefined> {
    for (let i = 0; i < names.length; i++) {
      const name = names.shift()!;
      names.push(name);
      const posts =
        controlPosts.get(name) ??
        kindCase(
          [name],
          showable(await services.verification.postsMentioning(name, POSTS_PER_NAME)),
          POSTS_PER_NAME,
        )?.posts ??
        [];
      controlPosts.set(name, posts);
      const post = posts.find((p) => !asked.has(`${name}|${p.id}`));
      if (post) return { name, post };
    }
    return undefined;
  }

  async function askControl(name: string, post: Post, expect: EntryKind) {
    const result = await askKind(readers!, name, [post]);
    if ("stop" in result) {
      stop = result.stop;
      return;
    }
    // Asked is what both answered: a question spent on one reader is lost to the other.
    if (!bothAnswered(result.answers)) return;
    report.controls++;
    asked.add(`${name}|${post.id}`);
    thisRun.asked.push(`${name}|${post.id}`);
    for (const [reader, { answer }] of result.answers) {
      tallies.set(reader, addKindAnswer(tallies.get(reader) ?? {}, expect, answer));
      thisRun.controls[reader] = addKindAnswer(thisRun.controls[reader] ?? {}, expect, answer);
      if (answer !== expect && answer !== "unclear")
        thisRun.wrong.push({ name, postId: post.id, expect, reader, answer });
    }
  }

  async function readEntries() {
    const caps = {
      scope: (
        await readLoopCap(ENTRY_KIND_ACTOR, ["scope_auto_applied"], MAX_READ_SCOPES_PER_RUN, now)
      ).cap,
      retire: (
        await readLoopCap(
          ENTRY_KIND_ACTOR,
          ["entry_auto_retired"],
          MAX_READ_RETIREMENTS_PER_RUN,
          now,
        )
      ).cap,
    };
    const ctx = await retireContext();
    const limit = opts.maxEntries ?? KIND_ENTRIES_PER_RUN;
    let examined = 0;
    for (const entry of await inOrder()) {
      // Past the cap for scopes most answers could only be thrown away, and the calls with them.
      if (stop || report.read >= limit || examined >= KIND_EXAMINE) return;
      if (report.scoped.length >= caps.scope) return;
      const filed = await services.verification.postsFiledUnder(entry.id, POSTS_PER_NAME);
      const shown = kindCase(scopeNames(entry), showable(filed));
      const signature = reportsSignature(shown?.posts.map((p) => p.id) ?? []);
      if (kindReadIsFresh(entry.kindRead, signature, now.getTime())) continue;
      examined++;
      const note = (read: Omit<EntryKindRead, "at" | "signature">): EntryKindRead => ({
        at,
        signature,
        ...read,
      });
      if (!shown) {
        report.noReports++;
        await write(entry.id, (d) => ({
          ...d,
          kindRead: note({ answers: {}, outcome: "no_reports" }),
        }));
        continue;
      }
      const result = await askKind(readers!, shown.name, shown.posts);
      if ("stop" in result) {
        stop = result.stop;
        return;
      }
      const answers = Object.fromEntries([...result.answers].map(([k, r]) => [k, r.answer]));
      if (!bothAnswered(result.answers)) {
        outcomes[entry.id] = "unanswered";
        await write(entry.id, (d) => ({
          ...d,
          kindRead: note({ answers, outcome: "unanswered" }),
        }));
        continue;
      }
      report.read++;
      const verdict = kindVerdict(report.readers, result.answers, tallies);
      let why: string | undefined;
      let full = false;
      let applied: Drone | undefined;
      let before: Drone | undefined;
      const decided = await write(entry.id, (d) => {
        before = d;
        applied = undefined;
        why = undefined;
        full = false;
        if (verdict) {
          const kind = verdict.kind;
          // Read again: a person, another loop or a merge may have settled it while we asked.
          why = !verdict.votes
            ? `the readers have not both earned a vote for "${kind}"`
            : !mayReadKind(d, now.getTime())
              ? "its scope was settled in the meantime"
              : kind === "not_a_system"
                ? readRetireBlock(d, ctx())
                : undefined;
          full = !why && kind === "not_a_system" && report.retired.length >= caps.retire;
          if (full) why = "the run had retired as many as it may";
          if (!why) applied = apply(d, kind, verdict.basis);
        }
        const outcome = applied
          ? verdict!.kind === "not_a_system"
            ? "retired"
            : "scoped"
          : why
            ? full
              ? "waiting"
              : "kept"
            : "rested";
        return { ...(applied ?? d), kindRead: note({ answers, outcome, ...(why ? { why } : {}) }) };
      });
      outcomes[entry.id] = !decided
        ? "moved on"
        : applied
          ? verdict!.kind
          : why
            ? "kept"
            : "rested";
      if (!decided) continue;
      if (applied) await record(before!, decided, verdict!.kind, verdict!.basis);
      else if (why) report.kept++;
      else report.rested++;
    }
  }

  function apply(d: Drone, kind: EntryKind, basis: KindBasis): Drone {
    if (kind !== "not_a_system") return withReadScope(d, kind, basis, at);
    const next = withRetirement(
      d,
      { rule: "readers", reason: `two readers found that "${d.name}" is not a system` },
      at,
    );
    return { ...next, retiredAuto: { ...next.retiredAuto!, basis } };
  }

  async function record(before: Drone, after: Drone, kind: EntryKind, basis: KindBasis) {
    const who = basis.readers.map((r) => modelFamily(r)).join(" and ");
    if (kind === "not_a_system") {
      report.retired.push(after.id);
      const event = entryRetiredEvent({
        drone: after,
        actor: ENTRY_KIND_ACTOR,
        reason: `${after.name} is not a system: two readers (${who}) say so, each quoting a report`,
      });
      await recordAutonomyEvent({
        ...event,
        after: { ...(event.after as object), ...basis } as unknown as LedgerJson,
      });
      return;
    }
    report.scoped.push(after.id);
    await recordAutonomyEvent({
      action: "scope_auto_applied",
      actor: ENTRY_KIND_ACTOR,
      actorKind: "system",
      targetCollection: "drones",
      targetId: after.id,
      category: SCOPE_AUTO_CATEGORY,
      before: { scope: before.scope ?? null },
      after: { scope: kind, ...basis } as unknown as LedgerJson,
      reason: `${after.name} is ${SCOPE_LABEL[kind].toLowerCase()}: two readers (${who}) say so, each quoting a report`,
      reversible: true,
    });
  }

  /** Change one entry as it is stored now; undefined when it is gone or was written meanwhile. */
  async function write(id: string, change: (d: Drone) => Drone): Promise<Drone | undefined> {
    const fresh = (await documents.loadByIds("drones", [id]))[0];
    if (!fresh) return undefined;
    rows.set(id, fresh);
    const next = change(fresh.doc);
    try {
      rows.set(id, { doc: next, rev: await documents.put("drones", next, fresh.rev) });
      return next;
    } catch (e) {
      if (e instanceof DocumentConflictError) return undefined;
      throw e;
    }
  }

  /** Entries without a scope: those a search for figures would take next, then the most reported. */
  async function inOrder(): Promise<Drone[]> {
    const view = catalogueView(stored());
    const since = new Date(now.getTime() - REPORTED_WINDOW_MS).toISOString();
    const reports = recentReports(
      view,
      await services.echo.collectedPosts(since, []),
      now.getTime(),
    );
    return (
      view
        .filter((d) => mayReadKind(d, now.getTime()))
        // Its reports are not known yet: only what is too fresh whatever they are is left out here.
        .filter((d) => !kindReadIsFresh(d.kindRead, undefined, now.getTime()))
        .map((d) => ({
          d,
          posts: reports.get(d.id)?.posts ?? 0,
          open: headlineMeasures(d).confirmed.size === 0,
        }))
        .sort(
          (a, b) =>
            Number(b.open && b.posts > 0) - Number(a.open && a.posts > 0) ||
            b.posts - a.posts ||
            a.d.id.localeCompare(b.d.id),
        )
        .map((x) => x.d)
    );
  }
}

/** The readers' record and what the loop has done, for the Operations page. */
export async function entryKindStatus(now = new Date()): Promise<EntryKindStatus> {
  const services = serverServices();
  const readers = (juryReaders() ?? []).map(readerKey);
  const bar = {
    controls: JURY_MIN_CONTROLS,
    budget: JURY_CONTROL_BUDGET,
    windowDays: JURY_WINDOW_MS / 86_400_000,
  };
  const none = { made: 0, takenBack: 0 };
  if (!services.backend.capabilities.sql)
    return { readers, standing: {}, bar, scoped: none, retired: none, open: 0, read: 0 };
  const { tallies, lastRun } = await readKindTallies(now);
  const count = (events: readonly AutonomyEvent[]) => {
    const own = events.filter((e) => e.actor === ENTRY_KIND_ACTOR);
    return { made: own.length, takenBack: own.filter((e) => e.reversedBy).length };
  };
  const documents = await services.backend.documents();
  const drones = ((await documents.load("drones")) ?? []).map((r) => r.doc);
  const open = catalogueView(drones).filter((d) => mayReadKind(d, now.getTime()));
  return {
    readers,
    standing: standingOf(readers, tallies),
    bar,
    scoped: count(await services.ledger.byActions(["scope_auto_applied"], 5000)),
    retired: count(await services.ledger.byActions(["entry_auto_retired"], 5000)),
    open: open.length,
    read: open.filter((d) => d.kindRead).length,
    ...(lastRun ? { lastRun: { at: lastRun.at, reason: lastRun.reason ?? "" } } : {}),
  };
}
