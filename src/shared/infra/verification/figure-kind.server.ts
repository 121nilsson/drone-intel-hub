import { claimGrade, kindHolds } from "@/entities/drone/claim-review";
import { extractorModels, type ReaderOption } from "@/entities/drone/entailment";
import {
  asksKind,
  claimsOnce,
  editKinds,
  FIGURE_KIND_VERSION,
  figureKindPrompt,
  figureQuestion,
  kindControlId,
  kindStandings,
  needsKind,
  ownerReleases,
  planKindHolds,
  readKindReply,
  VERDICT_OF,
  waitsForKindHold,
  withChange,
  withKind,
  type FigureQuestion,
  type KindCase,
  type KindChange,
  type KindStanding,
} from "@/entities/drone/figure-kind";
import { SHARE_SPENT } from "@/entities/ops/loop-shares";
import { modelFamily } from "@/entities/drone/identity-jury";
import { KNOWN_ANSWER_KIND } from "@/entities/drone/known-answers";
import { textLanguage } from "@/entities/drone/audit";
import type { ClaimFigureKind, Drone, FigureKind } from "@/entities/drone/types";
import type { AiPurpose } from "@/shared/contracts/ai-usage-repo";
import type { FigureKindRun, FigureKindStatus } from "@/shared/contracts/figure-kind";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { outputStop } from "@/shared/infra/loop-budget.server";
import { parseModelJson } from "@/shared/infra/model-json";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { claimFingerprint } from "./audit-freeze.server";
import { challengerOptions } from "./challenger.server";
import { ask, CHARS_PER_TOKEN, recordUsage } from "./entailment.server";
import CASES from "./figure-kind-cases.json";

/**
 * The run that asks what a confirmed headline figure is said of (entities/drone/figure-kind.ts).
 *
 *  - Switch: `figure_kind`. Off releases every hold on the next run and asks nothing.
 *  - Gate: a model family holds only what it has earned on figures whose kind is known.
 *  - Record: `SpecClaim.figureKind`, one `figure_kind_held` event per hold, with an undo on the
 *    Ledger page.
 *  - Brake: a cap per run (loop-cap.ts), and release when the family proves over budget.
 */

export const FIGURE_KIND_ACTOR = "verification:kind";

/** Known cases asked per run, until every reader has answered them all. */
export const CASES_PER_RUN = 60;
/** Figures read per run. */
export const READS_PER_RUN = 100;
/** The most figures one run may hold, however good the record. */
export const KIND_HOLDS_PER_RUN = 20;
/** Questions a reader may fail on in one run before it is left for the next. */
const FAILURES_PER_READER = 3;
/**
 * Cases and figures a reader gave no usable answer on, the longest ago first. They are asked after
 * everything else, a few a run, and no longer count against the reader: some it may always refuse. A
 * restart forgets them.
 */
const failedOn = new Set<string>();
/** Of those, how many a run asks again. */
const RETRIES_PER_RUN = 3;
/** Readings kept in memory between writes: what a restart in the middle can lose. */
const READS_PER_WRITE = 20;
/**
 * The part of the readers' share the figures may take: the rest is left for the uncertain claims, the
 * controls and the jury, as the second reader leaves it when it reads verified claims.
 */
const FIGURES_CEILING_SHARE = 0.5;
/** The run ends its asking here, well before the next one starts. */
const RUN_MS = 25 * 60_000;

const PURPOSE: AiPurpose = "figure_kind";

export const kindCases = CASES as readonly KindCase[];

const standingsNow = async (): Promise<KindStanding[]> =>
  kindStandings(
    await serverServices().verification.knownAnswerRows(FIGURE_KIND_VERSION),
    kindCases,
  );

/** One question to one reader; undefined when it gave no answer. */
async function askOne(
  reader: ReaderOption,
  q: FigureQuestion,
): Promise<{ kind: FigureKind; span?: string } | { refused: boolean; spent: boolean }> {
  const { system, prompt } = figureKindPrompt(q);
  const input = Math.ceil((system.length + prompt.length) / CHARS_PER_TOKEN);
  const res = await ask(reader, system, prompt, PURPOSE, true);
  if (!res.ok) {
    if (!res.outage) await recordUsage(PURPOSE, { input, output: 0 });
    return {
      // Paused or over its budget, it would refuse the next one too.
      refused: res.outage && !res.unanswered && !res.oversized,
      spent: !!res.loopSpent,
    };
  }
  await recordUsage(
    PURPOSE,
    res.usage ?? { input, output: Math.ceil(res.content.length / CHARS_PER_TOKEN) },
  );
  return readKindReply(parseModelJson(res.content), q.text);
}

/** The readers of this run, one per model family, dropped when they refuse or fail too often. */
class Readers {
  private failures = new Map<ReaderOption, number>();
  private options: ReaderOption[];
  /** Every reader the run began with. */
  readonly configured: readonly ReaderOption[];
  /** Why a reader was left for the next run. */
  gone: string | undefined;
  private retries = 0;
  /** Questions that failed in an earlier run. */
  private readonly before: ReadonlySet<string> = new Set(failedOn);
  failedBefore = (key: string) => this.before.has(key);
  mayAsk = (key: string) => !this.before.has(key) || this.retries < RETRIES_PER_RUN;
  constructor(options: readonly ReaderOption[]) {
    this.options = options.filter(
      (o, i) => options.findIndex((x) => modelFamily(x.model) === modelFamily(o.model)) === i,
    );
    this.configured = this.options;
  }
  all = () => this.options;
  /** `key` names the question, so one that fails is asked last the next time. */
  async ask(reader: ReaderOption, q: FigureQuestion, key: string) {
    if (this.failedBefore(key)) this.retries++;
    const answer = await askOne(reader, q);
    if ("kind" in answer) {
      failedOn.delete(key);
      return answer;
    }
    const failed = (this.failures.get(reader) ?? 0) + (this.failedBefore(key) ? 0 : 1);
    this.failures.set(reader, failed);
    if (!answer.spent && !answer.refused) {
      failedOn.delete(key);
      failedOn.add(key);
    }
    if (answer.spent || answer.refused || failed >= FAILURES_PER_READER) {
      this.gone = answer.spent ? SHARE_SPENT : (this.gone ?? "a reader did not answer");
      this.options = this.options.filter((o) =>
        answer.spent ? o.provider !== reader.provider : o !== reader,
      );
    }
    return undefined;
  }
}

/** Those that failed go last, the longest ago first; the order is kept otherwise. */
const failedLast = <T>(list: readonly T[], key: (t: T) => string): T[] => {
  const order = [...failedOn];
  return [...list].sort((a, b) => order.indexOf(key(a)) - order.indexOf(key(b)));
};

/**
 * Cases each family has not answered, the family with the fewest left first: before the figures those
 * that never failed, after them (`again`) some of the others.
 */
async function askCases(
  readers: Readers,
  stop: () => Promise<string | undefined>,
  again = false,
): Promise<{ asked: number; left: number; stopped?: string }> {
  const { verification } = serverServices();
  const answered = new Set(
    (await verification.knownAnswerRows(FIGURE_KIND_VERSION)).map((r) => r.claimId),
  );
  const left = (o: ReaderOption) =>
    kindCases.filter((c) => {
      const id = kindControlId(c, o.model);
      return !answered.has(id) && readers.failedBefore(id) === again;
    });
  const waiting = () => readers.configured.reduce((n, o) => n + left(o).length, 0);
  let asked = 0;
  const order = [...readers.configured].sort((a, b) => left(a).length - left(b).length);
  for (const reader of order)
    for (const c of failedLast(left(reader), (x) => kindControlId(x, reader.model))) {
      if (asked >= CASES_PER_RUN) return { asked, left: waiting() };
      if (!readers.all().includes(reader)) break;
      const stopped = await stop();
      if (stopped) return { asked, left: waiting(), stopped };
      const id = kindControlId(c, reader.model);
      if (!readers.mayAsk(id)) return { asked, left: waiting() };
      const answer = await readers.ask(reader, c, id);
      if (!answer) continue;
      await verification.recordControl({
        kind: KNOWN_ANSWER_KIND,
        claimId: id,
        // No catalogue entry and no claim: the answer is about a stored case.
        droneId: c.system,
        specKey: c.attribute,
        family: "figure_kind",
        language: textLanguage(c.text),
        sourceId: id,
        trueValue: c.kind,
        alteredValue: c.value,
        askedDroneId: null,
        verdict: VERDICT_OF[answer.kind],
        span: answer.span ?? null,
        provider: reader.provider,
        model: reader.model,
        entailmentVersion: FIGURE_KIND_VERSION,
      });
      answered.add(id);
      asked++;
    }
  return { asked, left: waiting() };
}

interface Due {
  claimId: string;
  fingerprint: string;
  extractors: ReadonlySet<string>;
  question: FigureQuestion;
  at: number;
}

/** The figures with no reading as they stand, those of the newest posts first. */
async function dueFigures(drones: readonly Drone[]): Promise<Due[]> {
  const asked = claimsOnce(drones).flatMap(({ drone, spec, claim }) =>
    asksKind(spec, claim) ? [{ drone, spec, claim }] : [],
  );
  const ids = [...new Set(asked.map((t) => t.claim.sourceId))];
  const posts = new Map(
    ids.length
      ? (await serverServices().verification.postTexts(ids)).map((p) => [p.id, p] as const)
      : [],
  );
  return asked
    .flatMap(({ drone, spec, claim }): Due[] => {
      const post = posts.get(claim.sourceId);
      if (!post?.text) return [];
      const fingerprint = claimFingerprint(drone, spec, claim, post.text);
      if (!needsKind(claim, fingerprint)) return [];
      const question = figureQuestion(drone, spec, claim, post.text);
      return question
        ? [
            {
              claimId: claim.id,
              fingerprint,
              extractors: new Set(extractorModels(claim).map(modelFamily)),
              question,
              at: +post.created_at,
            },
          ]
        : [];
    })
    .sort((a, b) => b.at - a.at || a.claimId.localeCompare(b.claimId));
}

/** Applies `edit` to every entry it changes. What did not land is due again in the next run. */
async function store(drones: LocalDroneRepository, edit: (d: Drone) => Drone): Promise<void> {
  const failed: string[] = [];
  const off = drones.onStorageError((m) => failed.push(m));
  try {
    for (const d of drones.list()) {
      const next = edit(d);
      if (next !== d) drones.upsert(next, edit);
    }
    await drones.flush();
  } finally {
    off();
  }
  if (failed.length) console.error(`[verification:kind] a write failed: ${failed[0]}`);
}

let running: Promise<FigureKindRun> | undefined;

/** One run at a time. */
export function runFigureKinds(): Promise<FigureKindRun> {
  running ??= readKinds().finally(() => {
    running = undefined;
  });
  return running;
}

/** What a restart forgets: the run under way and what got no answer. For tests. */
export function resetFigureKindRun(): void {
  running = undefined;
  failedOn.clear();
}

async function readKinds(): Promise<FigureKindRun> {
  const run: FigureKindRun = {
    ran: false,
    reason: "",
    cases: 0,
    read: 0,
    found: 0,
    held: 0,
    released: 0,
    waiting: 0,
  };
  const { backend } = serverServices();
  if (!backend.capabilities.sql) return { ...run, reason: "no database configured" };
  const drones = new LocalDroneRepository();
  await drones.attach(await backend.documents());
  if (!autonomySwitchEnabled("figure_kind")) {
    const { released } = await hold(drones, [], false);
    return { ...run, released, reason: "switched off" };
  }

  const readers = new Readers(challengerOptions());
  if (!readers.all().length) return { ...run, reason: "no AI provider configured" };
  const endsAt = Date.now() + RUN_MS;
  const stop = async (opts: Parameters<typeof outputStop>[1]) =>
    Date.now() > endsAt ? "the run's time is up" : await outputStop("readers", opts);

  const cases = await askCases(readers, () => stop({ others: true }));
  run.cases = cases.asked;
  const standings = await standingsNow();
  const rank = new Map(
    standings.filter((s) => s.status === "earned").map((s, i) => [s.family, i] as const),
  );
  // Another family than every model that extracted the figure, the one with the best record first.
  const ableFor = (t: Due, among: readonly ReaderOption[]) =>
    among
      .filter((o) => rank.has(modelFamily(o.model)) && !t.extractors.has(modelFamily(o.model)))
      .sort((a, b) => rank.get(modelFamily(a.model))! - rank.get(modelFamily(b.model))!);
  const unread = rank.size ? await dueFigures(drones.list()) : [];
  // One whose extractors are all the readers there are waits for another reader, not for a run.
  const due = failedLast(
    unread.filter((t) => ableFor(t, readers.configured).length > 0),
    (t) => t.claimId,
  );
  // Read on an earlier claim or report text, until this run reads them.
  const stale = new Set(unread.map((t) => t.claimId));
  let unwritten = new Map<string, ClaimFigureKind>();
  const write = async () => {
    const batch = unwritten;
    unwritten = new Map();
    if (batch.size)
      await store(drones, (d) =>
        editKinds(d, (c) => {
          const reading = c.id ? batch.get(c.id) : undefined;
          return reading ? withKind(c, reading) : c;
        }),
      );
  };
  let ended = cases.stopped;
  try {
    for (const t of due) {
      if (run.read >= READS_PER_RUN || !readers.all().length || !readers.mayAsk(t.claimId)) break;
      ended ??= await stop({ part: FIGURES_CEILING_SHARE });
      if (ended) break;
      for (const reader of ableFor(t, readers.all())) {
        const answer = await readers.ask(reader, t.question, t.claimId);
        if (!answer) continue;
        unwritten.set(t.claimId, {
          ...answer,
          provider: reader.provider,
          model: reader.model,
          version: FIGURE_KIND_VERSION,
          claimFingerprint: t.fingerprint,
          at: new Date().toISOString(),
        });
        stale.delete(t.claimId);
        run.read++;
        if (answer.kind === "event" || answer.kind === "plan") run.found++;
        break;
      }
      if (unwritten.size >= READS_PER_WRITE) await write();
    }
    if (!ended && readers.all().length)
      run.cases += (await askCases(readers, () => stop({ others: true }), true)).asked;
  } finally {
    await write();
  }
  const { held, released } = await hold(drones, standings, true, stale);
  const waiting = due.length - run.read;
  // Its own caps are how a run ends, and a question no reader answers is tried again: neither is a
  // fault. A reader that left with work waiting is.
  if (waiting > 0 || cases.left > 0) ended ??= readers.gone;
  return {
    ...run,
    ran: true,
    held,
    released,
    waiting,
    ...(ended ? { cutShort: true } : {}),
    reason:
      ended ??
      (!rank.size
        ? "no reader has earned it on the known cases yet"
        : waiting > 0
          ? `${waiting} figure(s) left for the next run`
          : "every figure is read"),
  };
}

const SAID: Partial<Record<FigureKind, string>> = {
  event: "tells of one occasion with it",
  plan: "states it as a plan or a requirement",
};

const share = (s: KindStanding | undefined) =>
  s
    ? `it took ${s.falseHolds} of ${s.properties} known properties for something else (at most ${(s.bound * 100).toFixed(1)} %)`
    : "its record is not in";

/** Releases what has lost its reason, holds what has one within the cap, and brings the ledger level. */
async function hold(
  drones: LocalDroneRepository,
  standings: readonly KindStanding[],
  enabled: boolean,
  stale: ReadonlySet<string> = new Set(),
): Promise<{ held: number; released: number }> {
  const plan = (cap: number) =>
    planKindHolds(drones.list(), standings, { enabled, cap, stale }).changes;
  let changes = plan(KIND_HOLDS_PER_RUN);
  if (changes.some((c) => c.action === "held")) {
    const { cap } = await readLoopCap(
      FIGURE_KIND_ACTOR,
      ["figure_kind_held"],
      KIND_HOLDS_PER_RUN,
      new Date(),
    );
    changes = plan(cap);
  }
  if (changes.length) {
    const at = new Date().toISOString();
    const byClaim = new Map(changes.map((c) => [c.claimId, c]));
    await store(drones, (d) =>
      editKinds(d, (c, spec) => withChange(spec, c, c.id ? byClaim.get(c.id) : undefined, at)),
    );
  }
  return await recordHolds(drones, standings, changes);
}

/** The newest rows of this loop that are read to tell which holds the ledger has open. */
const ROWS_READ = 5000;

/**
 * One row for every hold the store has and the ledger does not, and for every open row whose value is
 * still on an entry and no longer held. (The row of a value that a new reading of its report replaced
 * stays as it was, as the second reader's holds do.) From what is stored and not from what the run planned, so a write that did not land gets no
 * row, and one whose row was lost (a restart in between) gets it in the next run.
 */
async function recordHolds(
  drones: LocalDroneRepository,
  standings: readonly KindStanding[],
  changes: readonly KindChange[],
): Promise<{ held: number; released: number }> {
  const done = { held: 0, released: 0 };
  // The cache may hold an older copy of an entry whose write met another entry's reload.
  await drones.reload();
  const events = await serverServices().ledger.byActions(
    ["figure_kind_held", "figure_kind_released"],
    ROWS_READ,
  );
  // By the claim's id: the attribute or the entry may have changed since. Newest first.
  const latest = new Map<string, { open: boolean; target: string }>();
  for (const e of events) {
    const id = e.targetId.split("/").at(-1)!;
    if (!latest.has(id))
      latest.set(id, { open: e.action === "figure_kind_held", target: e.targetId });
  }
  const why = new Map(changes.map((c) => [c.claimId, c.why]));
  const standing = new Map(standings.map((s) => [s.family, s]));
  for (const { drone, spec, claim: c } of claimsOnce(drones.list())) {
    const k = c.figureKind;
    if (!k) continue;
    const row = latest.get(c.id);
    const isHeld = kindHolds(c);
    if (isHeld === (row?.open ?? false)) continue;
    const family = modelFamily(k.model);
    const value = c.raw ?? String(c.value);
    const recorded = await recordAutonomyEvent({
      action: isHeld ? "figure_kind_held" : "figure_kind_released",
      actor: FIGURE_KIND_ACTOR,
      actorKind: "verifier",
      targetCollection: "drones",
      // A release answers the row it ends.
      targetId: isHeld ? `${drone.id}/${spec.key}/${c.id}` : row!.target,
      category: `figure_kind:${k.kind}`,
      before: { grade: isHeld ? "confirmed" : "unconfirmed", source: c.source, value },
      after: { grade: claimGrade(c), ...(isHeld && k.span ? { span: k.span } : {}) },
      reason: isHeld
        ? `${drone.name}: the report ${SAID[k.kind]} ("${value}"), and does not say what the system can do; read by ${family}, ${share(standing.get(family))}. The value is shown as unconfirmed`
        : `${drone.name}: the hold on "${value}" is released: ${why.get(c.id) ?? "it is no longer on the value"}`,
      reversible: isHeld,
    });
    if (recorded) done[isHeld ? "held" : "released"]++;
  }
  return done;
}

/** The owner's undo of one hold, from its Ledger row. The figure is not held again as it stands. */
export async function undoFigureKind(
  targetId: string,
): Promise<{ withdrawn: boolean; reason: string }> {
  const refuse = (reason: string) => ({ withdrawn: false, reason });
  // By its id: the value may have been filed under another key or entry since the hold was written.
  const claimId = targetId.split("/").at(-1)!;
  const drones = new LocalDroneRepository();
  await drones.attach(await serverServices().backend.documents());
  const found = claimsOnce(drones.list()).find(({ claim }) => claim.id === claimId);
  if (!found) return refuse("the value is no longer on the entry");
  const { drone, claim } = found;
  if (!kindHolds(claim)) return refuse("it is not held");
  const at = new Date().toISOString();
  // A merge may have left a copy of the value on the entry it took in.
  for (const d of drones
    .list()
    .filter((x) => x.specs.some((s) => s.claims.some((c) => c.id === claimId))))
    await drones.confirmed.edit(d.id, (x) =>
      editKinds(x, (c) => (c.id === claimId ? ownerReleases(c, at) : c)),
    );
  const value = claim.raw ?? String(claim.value);
  const recorded = await recordAutonomyEvent({
    action: "figure_kind_released",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "drones",
    targetId,
    before: { grade: "unconfirmed", source: claim.source, value },
    after: { grade: "confirmed" },
    reason: `${drone.name}: the owner took back the hold on "${value}"; it is not held again unless the value or its report is read anew`,
    reversible: false,
  });
  return recorded
    ? { withdrawn: true, reason: "taken back" }
    : refuse("the hold is off, but the ledger did not record it");
}

/** What the holds rest on and what they have done, for the Autonomy page. Read-only. */
export async function figureKindStatus(): Promise<FigureKindStatus> {
  const { backend } = serverServices();
  const rows = backend.capabilities.sql
    ? ((await (await backend.documents()).load("drones")) ?? [])
    : [];
  const all = claimsOnce(rows.map(({ doc }) => doc)).map(({ spec, claim }) => ({ spec, c: claim }));
  const families = [...new Set(challengerOptions().map((o) => modelFamily(o.model)))];
  const due = all.filter(({ spec, c }) => asksKind(spec, c));
  const asked = due.filter(({ c }) => {
    const extractors = new Set(extractorModels(c).map(modelFamily));
    return !!c.figureKind || families.some((f) => !extractors.has(f));
  });
  const held = all.filter(({ c }) => kindHolds(c));
  return {
    on: autonomySwitchEnabled("figure_kind"),
    cases: {
      properties: kindCases.filter((c) => c.kind === "property").length,
      others: kindCases.filter((c) => c.kind !== "property").length,
    },
    readers: await standingsNow(),
    asked: asked.length,
    noReader: due.length - asked.length,
    read: asked.filter(({ c }) => c.figureKind?.version === FIGURE_KIND_VERSION).length,
    events: held.filter(({ c }) => c.figureKind!.kind === "event").length,
    plans: held.filter(({ c }) => c.figureKind!.kind === "plan").length,
    waiting: asked.filter(({ spec, c }) => waitsForKindHold(spec, c)).length,
    ownerReleased: all.filter(({ c }) => c.figureKind?.releasedAt).length,
  };
}
