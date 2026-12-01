import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MonitoredSource } from "@/entities/source/types";
import { captureLogPrefix, dispatchCaptureEvent } from "@/entities/dispatch/capture-contract";
import {
  dispatchSha256,
  canonicalDispatchProjection,
  dispatchTextDigest,
} from "@/entities/dispatch/capture-projection";
import { simHash64 } from "@/entities/dispatch/simhash";
import { retainDispatchExcerpt } from "@/entities/dispatch/capture-retention";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  scheduledDispatchCapture,
  scheduledCaptureFor,
} from "@/shared/infra/dispatch-capture/capture-event.server";
import { collectSource, type CollectOptions, type Fetcher } from "@/shared/infra/ingest/collect";
import { requeueStale } from "@/shared/infra/ingest/requeue";
import { LocalDispatchRepository } from "@/shared/infra/storage/local/dispatch-repository";
import {
  DocumentConflictError,
  PermanentStoreError,
  type DocumentStore,
} from "@/shared/contracts/store";
import {
  captured,
  dockerAt,
  epochId,
  fixtureId,
  observedAt,
  rawDispatch,
  stream,
} from "./fixtures/dispatch-capture";

const source: MonitoredSource = {
  id: "fixture",
  platform: "RSS",
  name: "Fixture",
  handle: "fixture",
  domain: "Air",
  notes: "",
};
const text = "Private collected content. ".repeat(20);
const post = { id: rawDispatch.externalId, text, url: rawDispatch.url };
const fetcher: Fetcher = async () => ({ ok: true, posts: [post] });
const options = (): CollectOptions => {
  const prepareCapture = scheduledDispatchCapture();
  return { collectorEnvironment: "server", ...(prepareCapture ? { prepareCapture } : {}) };
};
const testStore = (put: DocumentStore["put"]): DocumentStore => ({
  load: async () => [],
  seed: async () => {},
  put,
  remove: async () => {},
});

let emitted: string[];
let brokenStdout: boolean;
beforeEach(() => {
  emitted = [];
  brokenStdout = false;
  const write = process.stdout.write.bind(process.stdout);
  vi.spyOn(process.stdout, "write").mockImplementation((chunk, encoding, callback) => {
    if (typeof chunk !== "string" || !chunk.startsWith(captureLogPrefix)) {
      return typeof encoding === "function"
        ? write(chunk, encoding)
        : write(chunk, encoding, callback);
    }
    if (brokenStdout) throw new Error("private diagnostic detail");
    emitted.push(chunk);
    return true;
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("DISPATCH_CAPTURE", "on");
  vi.stubEnv("DISPATCH_CAPTURE_EPOCH_ID", epochId);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function events() {
  return emitted.map((line) =>
    dispatchCaptureEvent.parse(JSON.parse(line.slice(captureLogPrefix.length))),
  );
}

describe("scheduled capture collection", () => {
  it("uses unpredictable capture IDs per item and one attempt ID per scheduled run", async () => {
    const repo = new LocalDispatchRepository();
    const schedule = options();
    await collectSource(source, fetcher, repo, schedule);
    await collectSource({ ...source, id: "other" }, fetcher, repo, schedule);
    await collectSource({ ...source, id: "third" }, fetcher, repo, options());
    const [first, duplicate, third] = events();
    expect(first?.epochId).toBe(epochId);
    expect(first?.attemptId).toBe(duplicate?.attemptId);
    expect(first?.attemptId).not.toBe(third?.attemptId);
    expect(new Set(events().map(({ captureId }) => captureId)).size).toBe(3);
    const stub = repo.list().find((d) => d.sourceId === "other")!;
    expect(stub).toMatchObject({
      status: "duplicate",
      duplicateOf: rawDispatch.id,
      text: "",
      contentHash: simHash64(text),
      capture: { originalTextDigest: dispatchTextDigest(text) },
    });
    expect(repo.list().find((d) => d.id === rawDispatch.id)?.capture?.captureId).toBe(
      first?.captureId,
    );
    const retained = retainDispatchExcerpt(
      Buffer.from(emitted.map((line) => `${dockerAt} ${line}`).join("")),
      stream,
      observedAt,
    );
    expect(retained.receipts.map(({ event }) => event)).toEqual(events());
    expect(JSON.stringify(emitted)).not.toMatch(
      /private-reference|Private collected|example\.test|token/,
    );
  });

  it("does not capture browser, manual, reanalysis, preloaded historical, or repeated rows", async () => {
    const repo = new LocalDispatchRepository();
    const historical = { ...rawDispatch, status: "processed" as const };
    const loadByIds = vi.fn(async () => [{ doc: historical, rev: 8 }]) as NonNullable<
      DocumentStore["loadByIds"]
    >;
    await repo.attach({ ...testStore(async () => 1), loadByIds });
    const report = await collectSource(source, fetcher, repo, options());
    expect(report.stored + report.duplicates).toBe(0);
    expect(repo.list()[0]?.capture).toBeUndefined();
    expect(requeueStale(repo, 1)).toBe(1);
    expect(repo.list()[0]?.capture).toBeUndefined();
    await repo.flush();
    const browser = new LocalDispatchRepository();
    await collectSource(source, fetcher, browser, { collectorEnvironment: "client" });
    await collectSource({ ...source, id: "manual" }, fetcher, browser, {
      collectorEnvironment: "server",
    });
    await collectSource(source, fetcher, browser, options());
    expect(browser.list().every((d) => !d.capture)).toBe(true);
    expect(events()).toHaveLength(0);
  });

  it.each([undefined, "off", "true", "ON"])("keeps capture off for switch %s", async (value) => {
    vi.stubEnv("DISPATCH_CAPTURE", value);
    const repo = new LocalDispatchRepository();
    await collectSource(source, fetcher, repo, options());
    expect(repo.list()[0]).toMatchObject({ status: "pending", contentHash: simHash64(text) });
    expect(repo.list()[0]?.capture).toBeUndefined();
    expect(events()).toHaveLength(0);
  });

  it("leaves ingestion working for bad epochs, unprojectable text, and emission failure", async () => {
    const repo = new LocalDispatchRepository();
    vi.stubEnv("DISPATCH_CAPTURE_EPOCH_ID", `${epochId}\n`);
    await collectSource(source, fetcher, repo, options());
    expect(repo.list()[0]?.capture).toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith("[dispatch-capture-diagnostic] invalid_epoch");
    vi.stubEnv("DISPATCH_CAPTURE_EPOCH_ID", epochId);
    const malformed: Fetcher = async () => ({ ok: true, posts: [{ ...post, text: "\uD800" }] });
    await collectSource({ ...source, id: "bad-text" }, malformed, repo, options());
    expect(repo.list()[0]?.capture).toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith(
      "[dispatch-capture-diagnostic] projection_unavailable",
    );
    brokenStdout = true;
    const report = await collectSource({ ...source, id: "emit-failure" }, fetcher, repo, options());
    expect(report.stored + report.duplicates).toBe(1);
    expect(repo.list()[0]?.capture).toBeDefined();
    expect(console.warn).toHaveBeenCalledWith("[dispatch-capture-diagnostic] emission_unavailable");
    expect(console.warn).not.toHaveBeenCalledWith(
      expect.stringContaining("private diagnostic detail"),
    );
  });

  it("emits before a pending write settles and never treats flush after failure as durability", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let reject!: (error: Error) => void;
    const put = new Promise<number>((_, fail) => {
      reject = fail;
    });
    const repo = new LocalDispatchRepository();
    await repo.attach(testStore(() => put));
    await collectSource(source, fetcher, repo, options());
    expect(events()[0]?.acceptance).toBe("optimistic_cache");
    expect(repo.busy).toBe(true);
    const doc = repo.list()[0]!;
    expect(scheduledCaptureFor(doc)).toEqual(doc.capture);
    expect(scheduledCaptureFor({ ...doc })).toBeUndefined();
    reject(new PermanentStoreError("fixture failure"));
    await repo.flush();
    expect(repo.list()).toEqual([]);
    await collectSource(source, fetcher, repo, options());
    expect(events()).toHaveLength(2);
    expect(events()[0]?.captureId).not.toBe(events()[1]?.captureId);
    await repo.flush();
  });

  it("keeps the winning marker when two collectors independently accept the same dispatch", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let winner: RawDispatch | undefined;
    const store = testStore(async (collection, doc) => {
      if (winner) throw new DocumentConflictError(collection, doc.id);
      winner = doc as RawDispatch;
      return 0;
    });
    store.load = (async () => (winner ? [{ doc: winner, rev: 0 }] : [])) as DocumentStore["load"];
    const a = new LocalDispatchRepository();
    const b = new LocalDispatchRepository();
    await Promise.all([a.attach(store), b.attach(store)]);
    await Promise.all([
      collectSource(source, fetcher, a, options()),
      collectSource(source, fetcher, b, options()),
    ]);
    expect(new Set(events().map(({ captureId }) => captureId)).size).toBe(2);
    await Promise.all([a.flush(), b.flush()]);
    expect(a.list()[0]?.capture).toEqual(winner?.capture);
    expect(b.list()[0]?.capture).toEqual(winner?.capture);
    await collectSource(source, fetcher, b, options());
    expect(events()).toHaveLength(2);
  });
});

describe("canonical capture projection", () => {
  it("uses fixed member order and explicit null optionals while ignoring processing state", () => {
    const { dispatch } = captured();
    const reversed = Object.fromEntries(Object.entries(dispatch).reverse());
    const marker = dispatch.capture;
    const canonical = canonicalDispatchProjection(dispatch, marker);
    expect(canonicalDispatchProjection(reversed, marker)).toBe(canonical);
    expect(
      canonicalDispatchProjection(
        {
          ...dispatch,
          publishedAt: null,
          contentHash: null,
          duplicateOf: null,
          text: "",
          status: "irrelevant",
          processedAt: "changed",
          candidateIds: ["new"],
        },
        marker,
      ),
    ).toBe(canonical);
    expect(JSON.parse(canonical).slice(-4)).toEqual([null, null, null, marker.originalTextDigest]);
    expect(dispatchSha256(canonical)).toBe(marker.projectionDigest);
    expect(
      dispatchSha256(canonicalDispatchProjection({ ...dispatch, url: "changed" }, marker)),
    ).not.toBe(marker.projectionDigest);
  });

  it("preserves UTF-8 Unicode and whitespace distinctions and rejects unsupported markers", () => {
    const { dispatch } = captured();
    expect(dispatchTextDigest(dispatch.text.normalize("NFC"))).not.toBe(
      dispatch.capture.originalTextDigest,
    );
    expect(dispatchTextDigest(dispatch.text.trim())).not.toBe(dispatch.capture.originalTextDigest);
    expect(dispatchTextDigest(dispatch.text.replace("\r\n", "\n"))).not.toBe(
      dispatch.capture.originalTextDigest,
    );
    expect(() =>
      canonicalDispatchProjection(dispatch, { ...dispatch.capture, projectionVersion: "v2" }),
    ).toThrow();
    expect(() =>
      canonicalDispatchProjection(dispatch, { ...dispatch.capture, unknown: true }),
    ).toThrow();
    expect(() =>
      canonicalDispatchProjection({ ...dispatch, id: fixtureId(10) }, dispatch.capture),
    ).toThrow();
  });
});
