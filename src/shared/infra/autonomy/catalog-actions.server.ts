import type { Drone } from "@/entities/drone/types";
import type { CatalogActionTarget, CatalogOp } from "@/shared/contracts/catalog-action-repo";
import { DocumentConflictError, type ServerDocumentStore } from "@/shared/contracts/store";
import { recordAutonomyEvent, type AutonomyEventInput } from "@/shared/infra/autonomy/ledger.server";
import {
  decideIntent,
  decideRevert,
  targetKey,
  type Stored,
} from "@/shared/infra/autonomy/catalog-action-plan";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * Journaled catalogue changes (migrations/030, docs/self-healing-identity-plan.md section 1).
 *
 * An action is written as `intent` with its exact inverse, applied document by document with a
 * revision check on each write, closed as `applied`, and recorded in the ledger. An undo restores
 * the stored inverse only while every target is still at the revision the action left; otherwise
 * it reports a conflict and writes nothing, so a later edit is never overwritten. A crash leaves
 * an `intent` row, and `recoverIntents` reads the documents to finish it or put it back.
 *
 * Nothing runs an action yet except tests: the merge and split loops are what will.
 */

export interface CatalogActionInput {
  kind: string;
  actor: string;
  targets: CatalogActionTarget[];
  postconditions: unknown;
  /** The new documents, one per target, in the order of `targets`. */
  forward: CatalogOp[];
  /** The documents as they are now, one per target, in the same order. */
  inverse: CatalogOp[];
  evidence: unknown;
  /** The ledger event that records the action; written once the action is applied. */
  ledger: AutonomyEventInput;
}

export type CatalogActionResult =
  | { status: "applied"; id: string; ledgerEventId: string | null }
  /** A target changed since it was read. Whatever had been written was put back. */
  | { status: "conflict"; id: string; targets: string[] }
  | { status: "failed"; id: string; error: string }
  | { status: "unavailable"; reason: string };

export type RevertResult =
  | { status: "reverted"; ledgerEventId: string | null }
  | { status: "noop" }
  | { status: "conflict"; targets: string[] }
  | { status: "refused"; reason: string }
  | { status: "failed"; error: string };

export interface RecoveryReport {
  applied: string[];
  failed: string[];
  /** Actions whose written part could not be put back because the document had moved on. */
  stuck: string[];
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function readStored(store: ServerDocumentStore, ops: readonly CatalogOp[]) {
  const loaded = await store.loadByIds("drones", [...new Set(ops.map((o) => o.id))]);
  const byId = new Map(loaded.map((v) => [v.doc.id, v]));
  return ops.map((op): Stored => byId.get(op.id) ?? null);
}

/**
 * Write one op against the revision the caller expects and return the revision it left (null when
 * the document is gone). Throws `DocumentConflictError` when the stored copy is not that one.
 */
async function writeOp(
  store: ServerDocumentStore,
  op: CatalogOp,
  expectedRevision: number | null,
): Promise<number | null> {
  if (op.doc) return store.put("drones", op.doc as Drone, expectedRevision);
  const [current] = await readStored(store, [op]);
  if (!current) {
    if (expectedRevision === null) return null;
    throw new DocumentConflictError("drones", op.id);
  }
  if (current.rev !== expectedRevision) throw new DocumentConflictError("drones", op.id);
  await store.remove("drones", op.id, current);
  return null;
}

function aligned(forward: readonly CatalogOp[], inverse: readonly CatalogOp[]) {
  const ok =
    forward.length === inverse.length &&
    forward.every((op, i) => targetKey(op) === targetKey(inverse[i]!)) &&
    new Set(forward.map(targetKey)).size === forward.length;
  if (!ok) throw new Error("An action needs one forward and one inverse op per distinct target.");
}

/** Put back the ops already written, newest first, each only if it is still where we left it. */
async function undoWritten(
  store: ServerDocumentStore,
  written: { inverse: CatalogOp; left: number | null }[],
): Promise<string[]> {
  const stuck: string[] = [];
  for (const { inverse, left } of [...written].reverse()) {
    try {
      await writeOp(store, inverse, left);
    } catch (e) {
      if (!(e instanceof DocumentConflictError)) throw e;
      stuck.push(targetKey(inverse));
    }
  }
  return stuck;
}

export async function runCatalogAction(input: CatalogActionInput): Promise<CatalogActionResult> {
  const services = serverServices();
  if (!services.backend.capabilities.sql)
    return { status: "unavailable", reason: "no database configured" };
  aligned(input.forward, input.inverse);
  const repo = services.catalogActions;
  const store = await services.backend.documents();

  const id = await repo.begin({
    kind: input.kind,
    actor: input.actor,
    targets: input.targets,
    postconditions: input.postconditions,
    forward: { ops: input.forward },
    inverse: { ops: input.inverse },
    evidence: input.evidence,
  });

  const written: { inverse: CatalogOp; left: number | null }[] = [];
  const left: Record<string, number | null> = {};
  try {
    for (const [i, op] of input.forward.entries()) {
      const rev = await writeOp(store, op, op.expectedRevision);
      left[targetKey(op)] = rev;
      written.push({ inverse: input.inverse[i]!, left: rev });
    }
  } catch (e) {
    const stuck = await undoWritten(store, written);
    const conflict = e instanceof DocumentConflictError;
    await repo.markFailed(
      id,
      `${message(e)}${stuck.length ? `; could not put back ${stuck.join(", ")}` : ""}`,
    );
    return conflict
      ? { status: "conflict", id, targets: [`${e.collection}/${e.id}`] }
      : { status: "failed", id, error: message(e) };
  }

  await repo.markApplied(id, left);
  const ledgerEventId = await recordAutonomyEvent(input.ledger);
  if (ledgerEventId) await repo.linkLedgerEvent(id, ledgerEventId);
  return { status: "applied", id, ledgerEventId };
}

/**
 * Undo an applied action by restoring the documents it replaced. Reverting an action that is
 * already reverted does nothing. `opts.ledger` is the withdrawal event to record when it worked.
 */
export async function revertAction(
  id: string,
  opts: { by?: string; ledger?: AutonomyEventInput } = {},
): Promise<RevertResult> {
  const services = serverServices();
  const action = await services.catalogActions.get(id);
  if (!action) return { status: "refused", reason: "no such action" };
  const inverse = action.inverse.ops;
  const store = await services.backend.documents();
  const decision = decideRevert(
    action.status,
    action.forward.left,
    inverse,
    await readStored(store, inverse),
  );
  if (decision.do === "noop") return { status: "noop" };
  if (decision.do === "refuse") return { status: "refused", reason: decision.reason };
  if (decision.do === "conflict") return { status: "conflict", targets: decision.targets };

  const done: { inverse: CatalogOp; left: number | null }[] = [];
  try {
    for (const { op, expectedRevision } of decision.ops) {
      const rev = await writeOp(store, op, expectedRevision);
      // What to put back if a later op fails: the document as it stood before this restore.
      const forwardOp = action.forward.ops.find((f) => targetKey(f) === targetKey(op));
      if (forwardOp) done.push({ inverse: forwardOp, left: rev });
    }
  } catch (e) {
    await undoWritten(store, done);
    if (e instanceof DocumentConflictError)
      return { status: "conflict", targets: [`${e.collection}/${e.id}`] };
    return { status: "failed", error: message(e) };
  }
  // Two undos racing: only the one that closes the row is the undo.
  if (!(await services.catalogActions.markReverted(id, opts.by ?? "system")))
    return { status: "noop" };
  const ledgerEventId = opts.ledger ? await recordAutonomyEvent(opts.ledger) : null;
  return { status: "reverted", ledgerEventId };
}

/**
 * Settle every action a crash left in `intent`: finished when the whole forward state is stored,
 * otherwise whatever part was written is put back and the action is closed as failed.
 */
export async function recoverIntents(): Promise<RecoveryReport> {
  const services = serverServices();
  const report: RecoveryReport = { applied: [], failed: [], stuck: [] };
  if (!services.backend.capabilities.sql) return report;
  const repo = services.catalogActions;
  const store = await services.backend.documents();
  for (const action of await repo.openIntents()) {
    const forward = action.forward.ops;
    const decision = decideIntent(
      forward,
      action.inverse.ops,
      await readStored(store, forward),
    );
    if (decision.do === "mark_applied") {
      if (await repo.markApplied(action.id, decision.left)) report.applied.push(action.id);
      continue;
    }
    const stuck = await undoWritten(
      store,
      decision.restore.map(({ op, expectedRevision }) => ({
        inverse: op,
        left: expectedRevision,
      })),
    );
    if (stuck.length) report.stuck.push(action.id);
    await repo.markFailed(
      action.id,
      decision.do === "roll_back"
        ? `crashed after a partial write; restored ${decision.restore.length} document(s)${
            stuck.length ? `, could not restore ${stuck.join(", ")}` : ""
          }`
        : "crashed before anything was written",
    );
    report.failed.push(action.id);
  }
  return report;
}
