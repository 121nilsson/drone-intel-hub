import type { JSONValue } from "postgres";
import type {
  CatalogAction,
  CatalogActionRepo,
  CatalogActionStatus,
} from "@/shared/contracts/catalog-action-repo";
import { db } from "@/shared/infra/postgres/db.server";
import { sanitizeJson } from "@/shared/infra/json-sanitize";

const json = (v: unknown) => db().json(sanitizeJson((v ?? null) as JSONValue));

interface Row {
  id: string;
  kind: string;
  at: Date;
  actor: string;
  status: CatalogActionStatus;
  targets: CatalogAction["targets"];
  postconditions: unknown;
  forward: CatalogAction["forward"];
  inverse: CatalogAction["inverse"];
  evidence: unknown;
  ledger_event_id: string | null;
  reverted_at: Date | null;
  reverted_by: string | null;
}

const COLUMNS = `id, kind, at, actor, status, targets, postconditions, forward, inverse, evidence,
  ledger_event_id, reverted_at, reverted_by`;

const toAction = (r: Row): CatalogAction => ({
  id: r.id,
  kind: r.kind,
  at: r.at.toISOString(),
  actor: r.actor,
  status: r.status,
  targets: r.targets,
  postconditions: r.postconditions,
  forward: r.forward,
  inverse: r.inverse,
  evidence: r.evidence,
  ledgerEventId: r.ledger_event_id,
  revertedAt: r.reverted_at ? r.reverted_at.toISOString() : null,
  revertedBy: r.reverted_by,
});

/** PostgreSQL adapter for CatalogActionRepo. */
export function createPostgresCatalogActionRepo(): CatalogActionRepo {
  return {
    async begin(a) {
      const [row] = await db()<{ id: string }[]>`
      insert into catalog_actions (kind, actor, status, targets, postconditions, forward, inverse,
                                   evidence)
      values (${a.kind}, ${a.actor.slice(0, 200)}, 'intent', ${json(a.targets)},
              ${json(a.postconditions)}, ${json(a.forward)}, ${json(a.inverse)},
              ${json(a.evidence)})
      returning id`;
      if (!row) throw new Error("The catalogue action journal did not return an id.");
      return row.id;
    },

    async markApplied(id, left) {
      const rows = await db()`
      update catalog_actions
         set status = 'applied', forward = jsonb_set(forward, '{left}', ${json(left)})
       where id = ${id} and status = 'intent' returning id`;
      return rows.length > 0;
    },

    async markFailed(id, reason) {
      const rows = await db()`
      update catalog_actions
         set status = 'failed',
             evidence = jsonb_set(case when jsonb_typeof(evidence) = 'object' then evidence
                                       else '{}'::jsonb end,
                                  '{failure}', to_jsonb(${reason.slice(0, 1000)}::text))
       where id = ${id} and status = 'intent' returning id`;
      return rows.length > 0;
    },

    async markReverted(id, by) {
      const rows = await db()`
      update catalog_actions set status = 'reverted', reverted_at = now(), reverted_by = ${by}
       where id = ${id} and status = 'applied' returning id`;
      return rows.length > 0;
    },

    async linkLedgerEvent(id, eventId) {
      await db()`update catalog_actions set ledger_event_id = ${eventId} where id = ${id}`;
    },

    async get(id) {
      const [row] = await db()<Row[]>`
      select ${db().unsafe(COLUMNS)} from catalog_actions where id = ${id}`;
      return row ? toAction(row) : null;
    },

    async openIntents() {
      const rows = await db()<Row[]>`
      select ${db().unsafe(COLUMNS)} from catalog_actions where status = 'intent' order by at`;
      return rows.map(toAction);
    },
  };
}
