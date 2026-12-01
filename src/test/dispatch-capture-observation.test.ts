import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { assessDispatchCapture } from "@/entities/dispatch/capture-assessment";
import { dispatchSha256 } from "@/entities/dispatch/capture-projection";
import { maxDispatchLogBytes, retainDispatchExcerpt } from "@/entities/dispatch/capture-retention";
import {
  connectDispatchObserver,
  observeDispatchRow,
} from "@/shared/infra/postgres/dispatch-capture-observer.server";
import {
  captured,
  captureId,
  dataset,
  eventLine,
  fixtureEvidence,
  fixtureId,
  observedAt,
  policyFor,
  rawDispatch,
  receiptFor,
  replicaId,
  stream,
} from "./fixtures/dispatch-capture";
// @ts-expect-error The native Phase 2A1 publisher has no TypeScript declarations.
import { publishEvidence } from "../../scripts/lib/release-evidence.mjs";

const receipt = receiptFor();
const retained = fixtureEvidence("receipt", receipt);
const digest = dispatchSha256(retained.bytes);
const target = { profile: dataset, receipt, receiptDigest: digest, dispatchId: rawDispatch.id };
const mode = [{ transaction_read_only: "on" }];
const bound = [
  {
    cluster_id: dataset.clusterId,
    database: dataset.database,
    role: dataset.role,
    login: dataset.role,
    disallowed_privilege: false,
  },
];
type Db = Parameters<typeof observeDispatchRow>[0];

function fakeDatabase(...steps: unknown[]) {
  const statements: { sql: string; args: unknown[] }[] = [];
  const tx = async (chunks: TemplateStringsArray, ...args: unknown[]) => {
    statements.push({ sql: chunks.join("?").trim(), args });
    const step = steps.shift();
    if (step instanceof Error) throw step;
    return step;
  };
  const begin = vi.fn(async (_mode: string, callback: (tag: typeof tx) => unknown) => callback(tx));
  return { db: { begin } as unknown as Db, begin, statements };
}

function dbRow(
  doc: Record<string, unknown> = captured().dispatch,
  extra: Record<string, unknown> = {},
) {
  return {
    id: rawDispatch.id,
    source_id: rawDispatch.sourceId,
    created_at_utc: "2026-03-01T10:01:02.000000Z",
    content_hash: null,
    rev: "10",
    data: doc,
    ...extra,
  };
}

async function observe(...rows: unknown[]) {
  return observeDispatchRow(fakeDatabase(mode, bound, rows).db, target, () => new Date(observedAt));
}
const report = (...inputs: ReturnType<typeof fixtureEvidence>[]) =>
  assessDispatchCapture(captureId, inputs, policyFor(inputs));
const state = (
  assessment: ReturnType<typeof report>,
  key: keyof ReturnType<typeof report>["predicates"],
) => assessment.predicates[key].state;

describe("PostgreSQL observer with a fake SQL connection", () => {
  it("uses a read-only transaction, validates the scope, and selects exactly one bound primary key", async () => {
    const fake = fakeDatabase(mode, bound, [dbRow()]);
    const record = await observeDispatchRow(fake.db, target);
    expect(fake.begin).toHaveBeenCalledWith("read only", expect.any(Function));
    expect(fake.statements[0]?.sql).toBe("show transaction_read_only");
    expect(fake.statements[1]?.sql).toMatch(/pg_catalog\.pg_control_system/);
    expect(fake.statements[1]?.sql).toContain("has_schema_privilege('public', 'CREATE')");
    expect(fake.statements[1]?.sql).toContain(
      "has_table_privilege('public.dispatches', 'DELETE,TRUNCATE,TRIGGER')",
    );
    expect(fake.statements[1]?.sql).toContain(
      "has_any_column_privilege('public.dispatches', 'INSERT,UPDATE,REFERENCES')",
    );
    expect(fake.statements[2]?.sql).toMatch(/from public\.dispatches where id = \?/);
    expect(fake.statements[2]?.args).toEqual([1024 * 1024, rawDispatch.id]);
    expect(
      fake.statements.every(
        ({ sql }) => !/^(?:insert|update|delete|create|alter|drop|truncate)\b/i.test(sql),
      ),
    ).toBe(true);
    expect(JSON.stringify(record)).not.toContain(rawDispatch.id);
    expect(JSON.stringify(record)).not.toContain(rawDispatch.url);
    expect(JSON.stringify(record)).not.toContain(dataset.role);
    expect(record.row).toMatchObject({ state: "found", revision: "10" });
    const assessed = report(retained, fixtureEvidence("row", record));
    expect(Object.values(assessed.predicates).map(({ state }) => state)).toEqual([
      "corroborated",
      "corroborated",
      "corroborated",
      "corroborated",
      "unavailable",
    ]);
  });

  it("refuses a selector that cannot bind the receipt before starting a transaction", async () => {
    const { db, begin } = fakeDatabase();
    await expect(
      observeDispatchRow(db, { ...target, dispatchId: "different|private" }),
    ).rejects.toThrow("selector does not match receipt");
    expect(begin).not.toHaveBeenCalled();
  });

  it.each([
    ["read_only_unconfirmed", [{ transaction_read_only: "off" }], bound],
    ["dataset_mismatch", mode, [{ ...bound[0], cluster_id: "1" }]],
    ["dataset_mismatch", mode, [{ ...bound[0], role: "application_writer" }]],
    ["dataset_mismatch", mode, [{ ...bound[0], login: "application_writer" }]],
    ["role_can_write", mode, [{ ...bound[0], disallowed_privilege: true }]],
    ["role_can_write", mode, [{ ...bound[0], disallowed_privilege: null }]],
  ])(
    "returns %s and never runs the row query for unsafe sessions",
    async (expected, readOnly, scope) => {
      const fake = fakeDatabase(readOnly, scope);
      const record = await observeDispatchRow(fake.db, target);
      expect(record.row.state).toBe(expected);
      expect(fake.statements.some(({ sql }) => sql.includes("from public.dispatches"))).toBe(false);
      expect(state(report(retained, fixtureEvidence("row", record)), "capture_row_observed")).toBe(
        "unavailable",
      );
    },
  );

  it("requires a separately enrolled URL and rejects options or an endpoint override", async () => {
    const base = `postgresql://${dataset.role}:fixture-secret@${dataset.host}/${dataset.database}`;
    for (const url of [
      "",
      base.replace(dataset.role, "app"),
      base.replace(dataset.host, "other.test"),
      `${base}?sslmode=disable`,
    ]) {
      expect(() => connectDispatchObserver(dataset, url)).toThrow(
        "observer connection does not match enrolled TLS endpoint and role",
      );
    }
    // The driver is lazy. This verifies option construction only and opens no connection.
    const db = connectDispatchObserver(dataset, base);
    expect(db.options.ssl).toBe("verify-full");
    await db.end({ timeout: 1 });
  });

  it("represents a failed insert or crashed producer as absence, and accepts a later observation after delay", async () => {
    const missing = await observe();
    expect(missing.row.state).toBe("absent");
    const absentInput = fixtureEvidence("row", missing);
    expect(report(retained, absentInput).predicates.capture_row_observed).toEqual({
      state: "unavailable",
      reasons: ["absent"],
    });
    const present = fixtureEvidence("row", await observe(dbRow()));
    const delayed = report(retained, present, absentInput);
    expect(delayed.predicates.capture_row_observed).toEqual({
      state: "corroborated",
      reasons: ["absent", "capture_marker_observed_in_bound_row"],
    });
    expect(report(absentInput, present, retained, present)).toEqual(delayed);
    expect(state(report(present), "capture_row_observed")).toBe("unavailable");
  });

  it.each([
    ["57014", "read_timeout"],
    ["55P03", "read_timeout"],
    ["08006", "read_failed"],
  ])("classifies SQLSTATE %s as %s without retaining diagnostics", async (code, expected) => {
    const fake = fakeDatabase(
      mode,
      bound,
      Object.assign(new Error("very-private-detail"), { code }),
    );
    const record = await observeDispatchRow(fake.db, target);
    expect(record.row.state).toBe(expected);
    expect(JSON.stringify(record)).not.toContain("very-private-detail");
    expect(state(report(retained, fixtureEvidence("row", record)), "capture_row_observed")).toBe(
      "unavailable",
    );
  });

  it.each([
    ["capture ID", { captureId: fixtureId(500) }, "persisted_capture_id_mismatch"],
    ["epoch", { epochId: fixtureId(501) }, "persisted_epoch_mismatch"],
    [
      "digest",
      { projectionDigest: dispatchSha256("forged") },
      "persisted_projection_digest_mismatch",
    ],
  ])(
    "detects a changed %s without selecting the latest evidence",
    async (_detail, patch, reason) => {
      const { dispatch } = captured();
      const altered = fixtureEvidence(
        "row",
        await observe(dbRow({ ...dispatch, capture: { ...dispatch.capture, ...patch } })),
      );
      const valid = fixtureEvidence("row", await observe(dbRow()));
      const assessment = report(retained, altered, valid);
      expect(assessment.predicates.capture_row_observed).toMatchObject({
        state: "conflicting",
        reasons: expect.arrayContaining([reason]),
      });
      expect(report(valid, retained, altered)).toEqual(assessment);
    },
  );

  it("does not enroll historical, malformed, oversized, or mismirrored rows", async () => {
    const { dispatch } = captured();
    for (const [row, expected] of [
      [dbRow(rawDispatch as unknown as Record<string, unknown>), "unavailable"],
      [
        dbRow({ ...dispatch, capture: { ...dispatch.capture, schemaVersion: "unsupported" } }),
        "invalid",
      ],
      [dbRow(dispatch, { data: null }), "unavailable"],
      [dbRow(dispatch, { source_id: "other" }), "conflicting"],
      [dbRow(dispatch, { created_at_utc: "2026-03-01T10:01:02.000001Z" }), "conflicting"],
    ] as const) {
      expect(
        state(report(retained, fixtureEvidence("row", await observe(row))), "capture_row_observed"),
      ).toBe(expected);
    }
  });

  it("reconstructs immutable metadata after processing and independently checks only retained text", async () => {
    const { dispatch } = captured();
    const stripped = fixtureEvidence(
      "row",
      await observe(dbRow({ ...dispatch, status: "irrelevant", text: "", attempts: 2 })),
    );
    const lossy = report(retained, stripped);
    expect(state(lossy, "capture_projection_match")).toBe("corroborated");
    expect(state(lossy, "capture_original_text_match")).toBe("unavailable");
    const modifiedText = fixtureEvidence(
      "row",
      await observe(dbRow({ ...dispatch, text: "new text" })),
    );
    expect(state(report(retained, modifiedText), "capture_original_text_match")).toBe(
      "conflicting",
    );
    const modifiedUrl = fixtureEvidence(
      "row",
      await observe(dbRow({ ...dispatch, url: "changed" })),
    );
    expect(state(report(retained, modifiedUrl), "capture_projection_match")).toBe("conflicting");
    const unprojectable = fixtureEvidence("row", await observe(dbRow({ ...dispatch, url: null })));
    expect(state(report(retained, unprojectable), "capture_projection_match")).toBe("unavailable");
    expect(state(report(retained, unprojectable), "capture_original_text_match")).toBe(
      "unavailable",
    );
  });

  it("detects altered attempt context even when projection inputs are unavailable", async () => {
    const { dispatch } = captured();
    const observed = await observe(
      dbRow({
        ...dispatch,
        url: null,
        capture: { ...dispatch.capture, attemptId: fixtureId(602) },
      }),
    );
    expect(observed.projectionComparison).toBe("mismatch");
    const assessment = report(retained, fixtureEvidence("row", observed));
    expect(assessment.predicates.capture_row_observed).toEqual({
      state: "conflicting",
      reasons: ["persisted_capture_context_mismatch"],
    });
  });
});

describe("external retention and independently pinned evidence", () => {
  it("accepts only canonical timestamped event lines and retains partial coverage", () => {
    const event = captured().event;
    const bad = eventLine({ ...event, extra: "TOP-SECRET" });
    const duplicateMember = eventLine(event).replace(
      '"event":"capture_emitted"',
      '"event":"capture_emitted","event":"capture_emitted"',
    );
    const good = eventLine(event);
    const blob = Buffer.from(
      `unrelated raw text\n${bad}\n${duplicateMember}\n${good}\n${good}\n${good}`,
    );
    const retained = retainDispatchExcerpt(blob, stream, observedAt);
    expect(retained).toMatchObject({
      coverage: "partial",
      excerptStatus: "truncated",
      malformedCaptureLines: 2,
      excerptDigest: dispatchSha256(blob),
    });
    expect(retained.receipts).toHaveLength(1);
    expect(retained.receipts[0]?.lineDigest).toBe(dispatchSha256(good));
    expect(JSON.stringify(retained)).not.toMatch(/TOP-SECRET|unrelated raw text/);
    expect(retainDispatchExcerpt(Buffer.from(good), stream, observedAt).receipts).toEqual([]);
    expect(() =>
      retainDispatchExcerpt(Buffer.alloc(maxDispatchLogBytes + 1), stream, observedAt),
    ).toThrow("byte limit");
    expect(() =>
      retainDispatchExcerpt(Buffer.from(good), { ...stream, containerId: "short" }, observedAt),
    ).toThrow();
  });

  it("requires pinning exact receipt and row bytes, and honors revocations", async () => {
    const row = fixtureEvidence("row", await observe(dbRow()));
    const assessment = assessDispatchCapture(
      captureId,
      [{ ...retained, expectedDigest: digest }, row],
      policyFor([row]),
    );
    expect(state(assessment, "capture_event_observed")).toBe("unavailable");
    expect(
      assessment.evidence.some(
        ({ state, reason }) => state === "declared" && reason === "operator_pin_missing",
      ),
    ).toBe(true);
    expect(
      state(
        assessDispatchCapture(captureId, [retained, row], policyFor([retained])),
        "capture_row_observed",
      ),
    ).toBe("unavailable");
    expect(
      state(
        assessDispatchCapture(captureId, [retained, row], {
          ...policyFor([retained, row]),
          revokedDigests: [digest],
        }),
        "capture_row_observed",
      ),
    ).toBe("unavailable");
    const tampered = fixtureEvidence("receipt", {
      ...receipt,
      observedAt: "2026-03-01T10:20:00.000Z",
    });
    const integrity = assessDispatchCapture(
      captureId,
      [{ ...tampered, expectedDigest: digest }, row],
      policyFor([retained, row]),
    );
    expect(integrity.evidence.some(({ reason }) => reason === "expected_digest_mismatch")).toBe(
      true,
    );
    expect(state(integrity, "capture_event_observed")).toBe("unavailable");
    const invalid = fixtureEvidence("receipt", { ...receipt, schemaVersion: "unsupported" });
    expect(report(invalid).evidence[0]?.state).toBe("invalid");
    expect(state(assessDispatchCapture(captureId, [retained, row]), "capture_row_observed")).toBe(
      "unavailable",
    );
  });

  it("validates the operator dataset binding and rejects a row for an unrelated receipt", async () => {
    const before = await observe(dbRow());
    const wrong = fixtureEvidence("row", { ...before, datasetId: fixtureId(600) });
    const wrongDigest = fixtureEvidence("row", {
      ...before,
      receiptDigest: dispatchSha256("other receipt"),
    });
    const wrongBinding = fixtureEvidence("row", {
      ...before,
      datasetBinding: dispatchSha256("other instance"),
    });
    for (const row of [wrong, wrongDigest, wrongBinding]) {
      expect(state(report(retained, row), "capture_row_observed")).toBe("unavailable");
    }
    const ambiguous = {
      ...policyFor([retained]),
      datasets: [dataset, { ...dataset, id: fixtureId(603) }],
    };
    expect(assessDispatchCapture(captureId, [retained], ambiguous).policyState).toBe("invalid");
  });

  it("deduplicates replayed receipts, rejects incompatible claims, and keeps independent capture IDs separate", () => {
    expect(report(retained, retained)).toEqual(report(retained));
    const otherDigest = fixtureEvidence(
      "receipt",
      receiptFor({ ...captured().event, projectionDigest: dispatchSha256("incompatible") }),
    );
    const otherStream = fixtureEvidence("receipt", receiptFor(captured().event, replicaId));
    expect(state(report(retained, otherDigest), "capture_event_observed")).toBe("conflicting");
    expect(state(report(otherStream, retained), "capture_event_observed")).toBe("conflicting");
    const otherId = fixtureId(601);
    const otherCapture = fixtureEvidence(
      "receipt",
      receiptFor(captured(rawDispatch, otherId).event, replicaId),
    );
    expect(state(report(otherCapture, retained), "capture_event_observed")).toBe("corroborated");
    expect(
      state(
        assessDispatchCapture(
          otherId,
          [retained, otherCapture],
          policyFor([retained, otherCapture]),
        ),
        "capture_event_observed",
      ),
    ).toBe("corroborated");
    const outOfScope = fixtureEvidence("receipt", receiptFor(captured().event, "f".repeat(64)));
    expect(state(report(outOfScope), "capture_event_observed")).toBe("unavailable");
  });

  it("publishes content-addressed bytes atomically without replacing, and verifies via the offline CLI", () => {
    const temp = mkdtempSync(join(tmpdir(), "dispatch-capture-test-"));
    try {
      const log = join(temp, "excerpt.log");
      writeFileSync(log, `${eventLine(captured().event)}\n`);
      const cli = (args: string[]) =>
        spawnSync(process.execPath, ["scripts/dispatch-capture.mjs", ...args], {
          encoding: "utf8",
        });
      const exported = cli([
        "retain",
        "--log",
        log,
        "--engine-id",
        stream.engineId,
        "--container-id",
        stream.containerId,
        "--output",
        temp,
      ]);
      expect(exported.stderr).toBe("");
      expect(exported.status).toBe(0);
      const published = JSON.parse(exported.stdout).receipts[0] as { file: string; digest: string };
      const filename = join(temp, published.file);
      const bytes = readFileSync(filename);
      expect(dispatchSha256(bytes)).toBe(published.digest);
      expect(() => publishEvidence(temp, randomUUID(), JSON.parse(bytes.toString()))).toThrow(
        /EEXIST/,
      );
      expect(readFileSync(filename)).toEqual(bytes);
      expect(readdirSync(temp).filter((file) => file.endsWith(".tmp"))).toEqual([]);
      const policyFile = join(temp, "policy.json");
      writeFileSync(policyFile, JSON.stringify(policyFor([{ kind: "receipt", bytes }])));
      const verified = cli([
        "verify",
        "--policy",
        policyFile,
        "--capture-id",
        captureId,
        "--receipt",
        filename,
      ]);
      expect(verified.status).toBe(0);
      expect(JSON.parse(verified.stdout).predicates.capture_event_observed.state).toBe(
        "corroborated",
      );
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
});
