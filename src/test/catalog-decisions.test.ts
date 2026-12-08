import { afterEach, expect, it } from "vitest";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import { recordCatalogDecisions } from "@/shared/infra/autonomy/catalog-decisions.server";
import type { CatalogDecision } from "@/shared/infra/ingest/ingest-reports";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { setServerServices } from "@/shared/infra/server-services.server";

afterEach(() => setServerServices(null));

const base: CatalogDecision = {
  kind: "merged",
  by: "pipeline",
  droneId: "shahed-136",
  droneName: "Shahed-136",
  candidateId: "c1",
  dispatchId: "d1",
  confidence: 0.91,
  source: "TWZ · https://example.test/a",
};

it("writes one ledger event per merge and promotion, and says which can be undone as one step", async () => {
  const events: LedgerRecord[] = [];
  setServerServices({ ledger: { ...nullLedgerRepo, append: async (e) => (events.push(e), null) } });
  const { dispatchId: _post, ...noPost } = base;
  void _post;
  await recordCatalogDecisions([
    base,
    { ...base, kind: "promoted", by: "triage:corroboration", droneId: "new-1", candidateId: "c2" },
    { ...noPost, candidateId: "c3" },
  ]);
  // A merge is undone by reading its post again, so only one without a known post is final.
  expect(events.map((e) => [e.action, e.actor, e.reversible, e.confidence])).toEqual([
    ["candidate_auto_merged", "pipeline", true, 0.91],
    ["candidate_auto_promoted", "triage:corroboration", true, 0.91],
    ["candidate_auto_merged", "pipeline", false, 0.91],
  ]);
  expect(events[0]).toMatchObject({ targetCollection: "drones", targetId: "shahed-136" });
});

it("writes nothing for no decisions", async () => {
  const events: LedgerRecord[] = [];
  setServerServices({ ledger: { ...nullLedgerRepo, append: async (e) => (events.push(e), null) } });
  await recordCatalogDecisions([]);
  expect(events).toEqual([]);
});
