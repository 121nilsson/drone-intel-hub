import { afterEach, expect, it } from "vitest";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import {
  recordCatalogDecisions,
  recordCatalogRepair,
  recordQueueDrain,
} from "@/shared/infra/autonomy/catalog-decisions.server";
import type { CatalogDecision } from "@/shared/infra/ingest/ingest-reports";
import type { CatalogRepairReport } from "@/shared/infra/ingest/repair-catalog";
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

it("writes one ledger event per merge and promotion, and says which can be taken back", async () => {
  const events: LedgerRecord[] = [];
  setServerServices({ ledger: { ...nullLedgerRepo, append: async (e) => (events.push(e), null) } });
  const readings = [{ candidateId: "c3", added: ["operator|RU"] }];
  await recordCatalogDecisions([
    base,
    { ...base, kind: "promoted", by: "triage:corroboration", droneId: "new-1", candidateId: "c2" },
    { ...base, by: "triage:adjudication", candidateId: "c3", readings },
  ]);
  // Only a merge that recorded what it added can be taken back; a known post is not enough.
  expect(events.map((e) => [e.action, e.actor, e.reversible, e.confidence])).toEqual([
    ["candidate_auto_merged", "pipeline", false, 0.91],
    ["candidate_auto_promoted", "triage:corroboration", true, 0.91],
    ["candidate_auto_merged", "triage:adjudication", true, 0.91],
  ]);
  expect(events[0]).toMatchObject({ targetCollection: "drones", targetId: "shahed-136" });
  expect(events[2]).toMatchObject({ targetId: "shahed-136/c3", after: { readings } });
  // The row with an undo says which report it is about: an entry gains several.
  expect(events[2]!.reason).toContain(base.source);
  expect(events[0]!.reason).not.toContain(base.source);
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

const noRepair: CatalogRepairReport = {
  drones: 0,
  procurementsAdded: 0,
  linksNarrowed: 0,
  linksMarked: 0,
  linksDeferred: 0,
  counterpartsRemoved: 0,
  removed: {
    counterparts: [],
    payloads: [],
    components: [],
    startingLabels: [],
    eventDates: [],
    dealLinks: [],
    operators: [],
  },
  restored: [],
  entries: [],
  deferred: 0,
  originFills: [],
};

it("writes one event for a repair run, with what it took out, and none when nothing changed", async () => {
  const events: LedgerRecord[] = [];
  setServerServices({ ledger: { ...nullLedgerRepo, append: async (e) => (events.push(e), null) } });
  await recordCatalogRepair(noRepair);
  expect(events).toEqual([]);

  const dropped = { name: "missile", quantity: 600, evidence: "600 Missiles" };
  await recordCatalogRepair({
    ...noRepair,
    drones: 2,
    counterpartsRemoved: 2,
    removed: {
      counterparts: [{ droneId: "geran", name: "Geran", ids: ["geran-2", "geran-3"] }],
      payloads: [{ droneId: "geran", name: "Geran", observations: [dropped] }],
      components: [],
      startingLabels: [],
      eventDates: [],
      dealLinks: [],
      operators: [{ droneId: "fp-1", name: "FP-1", codes: ["RU"] }],
    },
    entries: [
      { droneId: "geran", name: "Geran", kind: "relations", detail: "counterpart link removed" },
      { droneId: "geran", name: "Geran", kind: "payloads", detail: "dropped" },
      { droneId: "fp-1", name: "FP-1", kind: "propulsion", detail: "filled" },
      { droneId: "fp-1", name: "FP-1", kind: "operators", detail: "taken out" },
    ],
  });
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    action: "catalog_repaired",
    actor: "catalog-repair",
    targetCollection: "drones",
    targetId: "catalogue",
    // The links and the observation are in `before`, whole: that is the way back.
    before: {
      counterparts: [{ droneId: "geran", ids: ["geran-2", "geran-3"] }],
      payloads: [{ droneId: "geran", observations: [dropped] }],
      operators: [{ droneId: "fp-1", codes: ["RU"] }],
    },
    after: {
      entries: 2,
      byKind: { relations: 1, payloads: 1, propulsion: 1, operators: 1 },
      counterpartsRemoved: 2,
      payloadsDropped: 1,
      componentsDropped: 0,
      operatorsDropped: 1,
      touched: [
        { droneId: "geran", name: "Geran", kinds: ["relations", "payloads"] },
        { droneId: "fp-1", name: "FP-1", kinds: ["propulsion", "operators"] },
      ],
    },
  });
  expect(events[0]!.reason).toContain("Catalogue repair on 2 entries");
  expect(events[0]!.reason).toContain("2 counterpart link(s)");
  expect(events[0]!.reason).toContain("1 payload observation(s) dropped");
});
