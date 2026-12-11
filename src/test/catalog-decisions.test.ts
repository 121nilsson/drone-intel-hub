import { afterEach, expect, it } from "vitest";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import {
  recordCatalogDecisions,
  recordQueueDrain,
} from "@/shared/infra/autonomy/catalog-decisions.server";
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

const quiet = {
  corroborated: 0,
  adjudicatedMerged: 0,
  adjudicatedReleased: 0,
  agedOut: 0,
  agedOutBy: { low_confidence: 0, not_a_system: 0, uncorroborated: 0, unsettled: 0, unreviewed: 0 },
  secondMerged: 0,
  secondReleased: 0,
  danglingReleased: 0,
  referencePromoted: 0,
  referenceDeferred: 0,
  nameMatched: 0,
  handedBack: 0,
};

it("writes one event for what the Queue's rules set aside in a sync, and none for a quiet sync", async () => {
  const events: LedgerRecord[] = [];
  setServerServices({ ledger: { ...nullLedgerRepo, append: async (e) => (events.push(e), null) } });
  // A promotion alone has its own event, so the queue event is not written for it.
  await recordQueueDrain({ ...quiet, corroborated: 3 });
  expect(events).toEqual([]);
  await recordQueueDrain({
    ...quiet,
    agedOut: 412,
    agedOutBy: { ...quiet.agedOutBy, not_a_system: 300, uncorroborated: 112 },
    danglingReleased: 2,
    handedBack: 25,
  });
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    action: "queue_set_aside",
    actor: "triage:rules",
    targetCollection: "candidates",
    reversible: true,
    after: { agedOut: 412, agedOutBy: { not_a_system: 300, uncorroborated: 112 }, handedBack: 25 },
  });
  expect(events[0]!.reason).toBe(
    "Queue: 412 set aside by age, 2 match(es) released as new names, 25 post(s) handed back for analysis",
  );
});
