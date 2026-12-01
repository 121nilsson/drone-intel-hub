import { vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type {
  Candidate,
  Drone,
  ExtractedSpec,
  Extraction,
  SpecClaim,
} from "@/entities/drone/types";
import { dispatchSha256 } from "@/entities/dispatch/capture-projection";
import { assessClaimLineage } from "@/entities/dispatch/lineage-assessment";
import type {
  LineageObservationV1,
  LineageSelector,
} from "@/entities/dispatch/lineage-observation";
import { observeDispatchRow } from "@/shared/infra/postgres/dispatch-capture-observer.server";
import { observeClaimLineage } from "@/shared/infra/postgres/claim-lineage-observer.server";
import {
  captured,
  captureId,
  capturedAt,
  dataset,
  epochId,
  fixtureEvidence,
  fixtureId,
  observedAt,
  policyFor,
  rawDispatch,
  receiptFor,
} from "./dispatch-capture";

export const reportText = "The fixture Lark drone weighs 3 kg. The fixture Swift drone spans 2 m.";
export const captureFixture = captured({ ...rawDispatch, text: reportText });
const receipt = receiptFor(captureFixture.event);
const receiptEvidence = fixtureEvidence("receipt", receipt);
const receiptDigest = dispatchSha256(receiptEvidence.bytes);
export const scope = { profile: dataset, receipt, receiptDigest };
export const now = () => new Date(observedAt);
export const source = `${rawDispatch.sourceName} · ${rawDispatch.url}`;
export const spec: ExtractedSpec = {
  key: "weight",
  label: "Weight",
  value: 3,
  unit: "kg",
  evidence: "weighs 3 kg",
};
export const specTwo: ExtractedSpec = {
  key: "wingspan",
  label: "Wingspan",
  value: 2,
  unit: "m",
  evidence: "spans 2 m",
};
export function droneFixture(id = "private-lark", name = "Fixture Lark"): Drone {
  return {
    id,
    name,
    aliases: [],
    domain: "Air",
    origin: "SE",
    operators: [],
    propulsion: "Unknown",
    summary: "Private document body",
    specs: [],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: capturedAt,
    updatedAt: capturedAt,
  };
}
export const extraction: Extraction = {
  name: "Fixture Lark",
  matchId: "private-lark",
  domain: "Air",
  aliases: [],
  operators: [],
  specs: [spec],
  rfBands: [],
  confidence: 0.96,
  rationale: "synthetic",
};
export const candidateId = fixtureId(500);
export const claimId = fixtureId(501);
const analysis = {
  schemaVersion: "dispatch-processing-attempt-1.0.0",
  captureId,
  epochId,
  dispatchId: rawDispatch.id,
  attemptId: fixtureId(502),
  mode: "initial",
  execution: "unavailable",
} as const;
const disposition = { outcome: "merged", writeIntent: "queued" } as const;
export const claim: SpecClaim = {
  id: claimId,
  value: spec.value,
  source,
  sourceId: rawDispatch.id,
  date: capturedAt,
  evidence: spec.evidence!,
  processingLineage: {
    schemaVersion: "claim-processing-occurrence-1.0.0",
    attempt: analysis,
    candidateId,
    claimId,
    application: "processing",
    droneId: "private-lark",
    specKey: spec.key,
    extractedKey: spec.key,
    semantic: "weight",
  },
};
export const candidate: Candidate = {
  id: candidateId,
  createdAt: capturedAt,
  raw: reportText,
  source,
  dispatchId: rawDispatch.id,
  status: "merged",
  resolvedInto: "private-lark",
  resolvedBy: "auto",
  tier: 1,
  extraction,
  processingLineage: { ...analysis, ...disposition },
};
export const drone: Drone = {
  ...droneFixture(),
  specs: [
    {
      key: spec.key,
      label: spec.label,
      discoveredBy: "ai",
      unit: "kg",
      semantic: "weight",
      claims: [claim],
    },
    { key: specTwo.key, label: specTwo.label, discoveredBy: "seed", unit: "m", claims: [] },
  ],
};
export const dispatch: RawDispatch = {
  ...captureFixture.dispatch,
  status: "processed",
  candidateIds: [candidateId],
  processingLineage: {
    ...analysis,
    result: "processed",
    outputs: [{ candidateId, ...disposition }],
  },
};
export const selection: LineageSelector = {
  dispatchId: dispatch.id,
  candidateId,
  claim: { droneId: drone.id, specKey: spec.key, claimId },
};

type Versioned<T> = { doc: T; rev: number; omitBody?: boolean };
export type RowFixtures = {
  dispatches: Versioned<RawDispatch>[];
  candidates: Versioned<Candidate>[];
  drones: Versioned<Drone>[];
};
export const rows: RowFixtures = {
  dispatches: [{ doc: dispatch, rev: 12 }],
  candidates: [{ doc: candidate, rev: 3 }],
  drones: [{ doc: drone, rev: 4 }],
};

export function fakeDatabase(
  fixtures: RowFixtures,
  options: {
    readOnly?: string;
    isolation?: string;
    writeRole?: boolean;
    clusterId?: string;
    error?: Error;
  } = {},
) {
  const statements: { sql: string; args: unknown[] }[] = [];
  const tx = async (parts: TemplateStringsArray, ...args: unknown[]) => {
    const sql = parts.join("?").trim();
    statements.push({ sql, args });
    if (sql === "show transaction_read_only")
      return [{ transaction_read_only: options.readOnly ?? "on" }];
    if (sql === "show transaction_isolation")
      return [{ transaction_isolation: options.isolation ?? "repeatable read" }];
    if (sql.includes("pg_control_system"))
      return [
        {
          cluster_id: options.clusterId ?? dataset.clusterId,
          database: dataset.database,
          role: dataset.role,
          login: dataset.role,
          disallowed_privilege: false,
        },
      ];
    if (sql.includes("has_table_privilege"))
      return [{ disallowed_privilege: options.writeRole ?? false }];
    if (options.error) throw options.error;
    const select = /from public\.(dispatches|candidates|drones) where id = \?$/.exec(sql);
    if (!select) throw new Error("Unexpected synthetic SQL");
    const table = select[1] as keyof RowFixtures;
    const item = fixtures[table].find(({ doc }) => doc.id === args.at(-1));
    if (!item) return [];
    const { doc } = item;
    return [
      {
        id: doc.id,
        rev: String(item.rev),
        data: doc,
        data_text: item.omitBody ? null : JSON.stringify(doc),
        ...("sourceId" in doc
          ? {
              source_id: doc.sourceId,
              content_hash: doc.contentHash ?? null,
              created_at_utc: `${doc.createdAt.slice(0, -1)}000Z`,
            }
          : {}),
        ...("status" in doc ? { status: doc.status } : {}),
        ...("tier" in doc ? { tier: doc.tier } : {}),
      },
    ];
  };
  const begin = vi.fn(async (_mode: string, callback: (tag: typeof tx) => unknown) => callback(tx));
  return {
    db: { begin } as unknown as Parameters<typeof observeClaimLineage>[0],
    begin,
    statements,
  };
}

export async function independentCapture(fixtures = rows) {
  const row = await observeDispatchRow(
    fakeDatabase(fixtures).db,
    { ...scope, dispatchId: dispatch.id },
    now,
  );
  return [receiptEvidence, fixtureEvidence("row", row)];
}

export const observe = (fixtures = rows, selector = selection) =>
  observeClaimLineage(fakeDatabase(fixtures).db, { ...scope, selector }, now);
const bytesOf = (record: unknown) => Buffer.from(`${JSON.stringify(record, null, 2)}\n`);
export const lineEvidence = (record: LineageObservationV1 | Record<string, unknown>) => ({
  bytes: bytesOf(record),
});
export const linePolicy = (inputs: { bytes: Uint8Array }[], revocations: string[] = []) => ({
  schemaVersion: "claim-lineage-policy-1.0.0",
  authority: "operator_observation",
  pins: inputs.map(({ bytes }) => dispatchSha256(bytes)),
  revokedDigests: revocations,
});
export async function assess(records: LineageObservationV1[], fixtures = rows) {
  const captureInputs = await independentCapture(fixtures);
  const inputs = records.map(lineEvidence);
  return assessClaimLineage(
    captureId,
    captureInputs,
    inputs,
    policyFor(captureInputs),
    linePolicy(inputs),
  );
}
