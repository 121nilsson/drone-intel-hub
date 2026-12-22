import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { notableAlerts } from "@/entities/ops/notable";
import type { DispatchRepository } from "@/shared/contracts/repository";
import type { ProbeRow } from "@/shared/contracts/probe-repo";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import { gradedDigest } from "@/shared/infra/evaluation/probe-grade";
import {
  MIN_PAIRED_POSTS,
  pairedShift,
  routeNames,
  signTestP,
  unpaired,
} from "@/shared/infra/evaluation/probe-standing";
import {
  awaitingPair,
  pipelineShift,
  shiftSince,
} from "@/shared/infra/evaluation/probe-standing.server";
import { pickProbes, type ProbeFixture } from "@/shared/infra/evaluation/probes.server";
import {
  heldAgainst,
  holdInForce,
  REREAD_MAX_HOLD_MS,
  REREAD_WAIT_MS,
  rereadDecision,
  type HoldEvent,
} from "@/shared/infra/evaluation/reread-hold";
import {
  holdBaseline,
  rereadHoldInForce,
  rereadStanding,
  requeueStaleWhenClear,
} from "@/shared/infra/evaluation/reread-hold.server";
import { PIPELINE_VERSION } from "@/shared/infra/ingest/pipeline-version";
import { archiveVersions } from "@/shared/infra/ingest/requeue";
import { nullProbeRepo } from "@/shared/infra/null-repos/probes";
import { setServerServices } from "@/shared/infra/server-services.server";

const OLD = "drone-osint-v0/1";
const T0 = Date.parse("2026-12-10T00:00:00Z");
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

const row = (fixture: string, at: number, ok: boolean, over: Partial<ProbeRow> = {}): ProbeRow => ({
  kind: "figure",
  family: "range",
  expected: "40 km",
  result: ok ? "ok" : "wrong",
  pipeline: PIPELINE_VERSION,
  checkDigest: gradedDigest(`digest-${fixture}`),
  runId: `run-${at}`,
  probedAt: iso(at),
  fixtureId: fixture,
  fixtureKind: "positive",
  language: "en",
  route: "model-a",
  outcome: "queued",
  ...over,
});
/** `n` posts, the first `bad` of them wrong. */
const posts = (n: number, bad: number, at: number, over: Partial<ProbeRow> = {}) =>
  Array.from({ length: n }, (_, i) => row(`fx-${i}`, at, i >= bad, over));

describe("the sign test", () => {
  it("is the upper tail of a fair coin", () => {
    expect(signTestP(0, 0)).toBe(1);
    expect(signTestP(0, 5)).toBe(1);
    expect(signTestP(5, 5)).toBeCloseTo(1 / 32);
    expect(signTestP(7, 7)).toBeCloseTo(1 / 128);
    expect(signTestP(9, 10)).toBeCloseTo(11 / 1024);
    expect(signTestP(1, 2)).toBeCloseTo(0.75);
  });
});

describe("the probes' reading of a change", () => {
  it("says nothing under 20 posts read on both sides", () => {
    const s = pairedShift(posts(19, 0, T0), posts(19, 19, T0 + HOUR));
    expect(s).toMatchObject({ paired: 19, worse: 19, verdict: "too_few" });
    expect(MIN_PAIRED_POSTS).toBe(20);
  });

  it("calls a regression when posts turn wrong beyond chance, and not on a few", () => {
    expect(pairedShift(posts(30, 0, T0), posts(30, 8, T0 + HOUR))).toMatchObject({
      paired: 30,
      worse: 8,
      better: 0,
      verdict: "regressed",
    });
    // 6 of 6 is p = 0.016: not under 1 %.
    expect(pairedShift(posts(30, 0, T0), posts(30, 6, T0 + HOUR)).verdict).toBe("no_regression");
    // As many turned right as wrong: noise, whatever the count.
    const before = [...posts(15, 15, T0), ...posts(30, 0, T0).slice(15)];
    const after = [...posts(15, 0, T0 + HOUR), ...posts(30, 30, T0 + HOUR).slice(15)];
    expect(pairedShift(before, after)).toMatchObject({
      worse: 15,
      better: 15,
      verdict: "no_regression",
    });
  });

  it("counts a post and its variants as one post", () => {
    // 5 posts, each with three variants: 20 fixtures, and 5 posts.
    const family = (at: number, badPosts: number) =>
      Array.from({ length: 5 }, (_, i) =>
        ["", "~unit", "~removal", "~distractor"].map((v) => row(`fx-${i}${v}`, at, i >= badPosts)),
      ).flat();
    expect(pairedShift(family(T0, 0), family(T0 + HOUR, 2))).toMatchObject({
      paired: 5,
      worse: 2,
      verdict: "too_few",
    });
    // One variant turning wrong is its post turning wrong, once.
    const after = posts(25, 0, T0 + HOUR).flatMap((r, i) => [
      r,
      row(`fx-${i}~unit`, T0 + HOUR, i >= 9),
    ]);
    const before = posts(25, 0, T0).flatMap((r, i) => [r, row(`fx-${i}~unit`, T0, true)]);
    expect(pairedShift(before, after)).toMatchObject({
      paired: 25,
      worse: 9,
      verdict: "regressed",
    });
  });

  it("counts a probe the chain threw on as a reading that is not right", () => {
    const thrown = posts(25, 0, T0 + HOUR).map((r, i): ProbeRow =>
      i < 8 ? { ...r, kind: "error", result: "error", checkDigest: undefined as never } : r,
    );
    expect(pairedShift(posts(25, 0, T0), thrown)).toMatchObject({
      paired: 25,
      worse: 8,
      verdict: "regressed",
    });
    // With nothing right to compare it with, a thrown probe is left out.
    expect(pairedShift(thrown, posts(25, 0, T0 + 2 * HOUR)).paired).toBe(17);
  });

  it("names the fixtures read on one side and not yet on the other", () => {
    expect(unpaired(posts(5, 0, T0), posts(3, 0, T0 + HOUR))).toEqual(new Set(["fx-3", "fx-4"]));
  });

  it("reads a fixture the chain threw on once more, and takes a second throw as its answer", () => {
    const thrown = (at: number): ProbeRow => ({
      ...row("fx-0", at, false),
      kind: "error",
      result: "error",
      checkDigest: undefined as never,
    });
    const before = posts(2, 0, T0);
    expect(unpaired(before, [thrown(T0 + HOUR), row("fx-1", T0 + HOUR, true)])).toEqual(
      new Set(["fx-0"]),
    );
    expect(unpaired(before, [thrown(T0 + HOUR), thrown(T0 + 2 * HOUR)])).toEqual(new Set(["fx-1"]));
  });

  it("counts a post once however many of its checks failed", () => {
    const before = posts(20, 0, T0).flatMap((r) => [r, { ...r, checkDigest: r.checkDigest + "b" }]);
    const after = posts(20, 20, T0 + HOUR).flatMap((r) => [
      r,
      { ...r, checkDigest: r.checkDigest + "b" },
    ]);
    expect(pairedShift(before, after)).toMatchObject({ paired: 20, worse: 20 });
  });

  it("pairs a post only when both sides graded the same checks, on its newest run", () => {
    const before = posts(25, 0, T0);
    const after = posts(25, 25, T0 + HOUR).map((r, i) =>
      i < 5 ? { ...r, checkDigest: "edited-fixture" } : r,
    );
    expect(pairedShift(before, after).paired).toBe(20);
    // An older wrong reading does not count once the post was read again.
    const reread = [...posts(25, 25, T0 + HOUR), ...posts(25, 0, T0 + 2 * HOUR)];
    expect(pairedShift(before, reread)).toMatchObject({ paired: 25, worse: 0 });
  });

  it("leaves out a row with no digest", () => {
    const after = posts(25, 25, T0 + HOUR).map((r, i): ProbeRow =>
      i < 5 ? { ...r, checkDigest: undefined as never } : r,
    );
    expect(pairedShift(posts(25, 0, T0), after).paired).toBe(20);
  });

  it("reads a route's models from the row", () => {
    expect(routeNames("model-a + model-b", "model-b")).toBe(true);
    expect(routeNames("model-ab", "model-a")).toBe(false);
  });
});

describe("the archive re-read hold", () => {
  const shift = (verdict: "regressed" | "no_regression" | "too_few") => ({
    paired: 30,
    worse: 9,
    better: 0,
    p: 0.002,
    verdict,
  });
  const held = (at: number, verdict = "waiting"): HoldEvent => ({
    action: "pipeline_reread_held",
    at: iso(at),
    verdict,
  });

  it("runs when no earlier version was ever probed, and when the probes read no worse", () => {
    expect(rereadDecision({ now: T0, events: [], shift: undefined })).toEqual({ run: true });
    // A hold whose comparison went away is ended in the ledger, not left standing.
    expect(
      rereadDecision({ now: T0 + HOUR, events: [held(T0, "regressed")], shift: undefined }),
    ).toEqual({ run: true, release: "no_baseline" });
    expect(rereadDecision({ now: T0, events: [], shift: shift("no_regression") })).toEqual({
      run: true,
      release: "passed",
    });
  });

  it("waits for the probes, starts them once, and gives up waiting after 36 hours", () => {
    const first = rereadDecision({ now: T0, events: [], shift: shift("too_few") });
    expect(first).toEqual({ run: false, hold: "waiting", record: true, startProbes: true });
    const later = rereadDecision({
      now: T0 + REREAD_WAIT_MS - 1,
      events: [held(T0)],
      shift: shift("too_few"),
    });
    expect(later).toEqual({ run: false, hold: "waiting", record: false, startProbes: false });
    expect(
      rereadDecision({ now: T0 + REREAD_WAIT_MS, events: [held(T0)], shift: shift("too_few") }),
    ).toEqual({ run: true, release: "unprobed" });
  });

  it("holds a version the probes call worse, for at most 7 days from the first hold", () => {
    const events = [held(T0)];
    expect(rereadDecision({ now: T0 + HOUR, events, shift: shift("regressed") })).toEqual({
      run: false,
      hold: "regressed",
      record: true,
      startProbes: false,
    });
    const both = [held(T0), held(T0 + HOUR, "regressed")];
    expect(
      rereadDecision({ now: T0 + REREAD_MAX_HOLD_MS - 1, events: both, shift: shift("regressed") }),
    ).toMatchObject({ run: false, record: false });
    expect(
      rereadDecision({ now: T0 + REREAD_MAX_HOLD_MS, events: both, shift: shift("regressed") }),
    ).toEqual({ run: true, release: "max_age" });
  });

  it("stays let through once released, whatever the probes say later", () => {
    const events: HoldEvent[] = [
      held(T0, "regressed"),
      { action: "pipeline_reread_released", at: iso(T0 + HOUR), verdict: "passed" },
    ];
    expect(rereadDecision({ now: T0 + 2 * HOUR, events, shift: shift("regressed") })).toEqual({
      run: true,
    });
    expect(holdInForce(events, T0 + 2 * HOUR)).toBeUndefined();
  });

  it("is in force only while the probes call the version worse, and no longer than 7 days", () => {
    expect(holdInForce([], T0)).toBeUndefined();
    expect(holdInForce([held(T0)], T0 + HOUR)).toBeUndefined();
    const both = [held(T0), held(T0 + HOUR, "regressed")];
    expect(holdInForce(both, T0 + 2 * HOUR)).toEqual({
      since: iso(T0 + HOUR),
      until: iso(T0 + REREAD_MAX_HOLD_MS),
    });
    // Past its maximum age the alert goes, even when no sync has come to release it.
    expect(holdInForce(both, T0 + REREAD_MAX_HOLD_MS)).toBeUndefined();
  });

  it("names the version an unreleased hold compares with", () => {
    expect(heldAgainst([])).toBeUndefined();
    expect(heldAgainst([{ ...held(T0), previous: OLD }])).toBe(OLD);
    expect(
      heldAgainst([
        { ...held(T0), previous: OLD },
        { action: "pipeline_reread_released", at: iso(T0 + HOUR), verdict: "passed" },
      ]),
    ).toBeUndefined();
  });
});

describe("the hold against the ledger and the probe results", () => {
  let probeRows: ProbeRow[];
  let ledger: AutonomyEvent[];
  let clock: number;
  let appendFails: boolean;

  beforeEach(() => {
    appendFails = false;
    probeRows = [];
    ledger = [];
    clock = T0;
    delete process.env["PROBE_BRAKE"];
    setServerServices({
      backend: { capabilities: { sql: true } } as never,
      probes: {
        ...nullProbeRepo,
        since: async () => {
          throw new Error("a loop read the ungraded probe rows");
        },
        graded: async () => probeRows,
      },
      ledger: {
        append: async (e: object) => {
          if (appendFails) throw new Error("the ledger is read-only");
          ledger.unshift({ ...(e as AutonomyEvent), id: `e${ledger.length}`, at: iso(clock) });
          return `e${ledger.length}`;
        },
        markReversed: vi.fn(async () => {}),
        page: async () => ({ events: [], nextCursor: null }),
        countsByAction: async () => ({}),
        byActions: async (actions: readonly string[]) =>
          ledger.filter((e) => actions.includes(e.action)),
        recent: async () => [],
        pruneHeartbeats: async () => {},
      } as never,
    });
  });
  afterEach(() => {
    setServerServices(null);
    delete process.env["PROBE_BRAKE"];
  });

  const at = (ms: number, baselines: readonly string[] = [OLD]) => {
    clock = ms;
    return rereadStanding({ baselines, now: new Date(ms) });
  };
  const old = (n: number) => posts(n, 0, T0 - 48 * HOUR, { pipeline: OLD });

  it("lets the re-read run, writing nothing, when the archive's version was never probed", async () => {
    probeRows = posts(30, 30, T0);
    expect(await at(T0)).toMatchObject({ run: true, startProbes: false });
    expect(await at(T0, [])).toMatchObject({ run: true, startProbes: false });
    expect(ledger).toEqual([]);
  });

  it("starts a new baseline when the grader changed: no regression from the change, none hidden", async () => {
    // Digests as they were stored before a grader version opened them.
    const before = old(30).map((r) => ({ ...r, checkDigest: `digest-${r.fixtureId}` }));
    probeRows = [...before, ...posts(30, 30, T0)];
    expect(await pipelineShift([OLD])).toBeUndefined();
    expect(await awaitingPair({ baseline: OLD })).toEqual(new Set());
    expect(await at(T0 + HOUR)).toMatchObject({ run: true });
    expect(ledger).toEqual([]);
    // The same posts graded by the rules in force on both sides are compared as ever.
    probeRows = [...before, ...old(30), ...posts(30, 12, T0)];
    expect(await at(T0 + 2 * HOUR)).toMatchObject({ run: false });
    expect(ledger[0]).toMatchObject({ verdict: "regressed", after: { previous: OLD } });
  });

  it("does not end a regressed hold because the grader changed, only its age does", async () => {
    probeRows = [...old(30), ...posts(30, 12, T0)];
    expect(await at(T0 + HOUR)).toMatchObject({ run: false });
    probeRows = probeRows.map((r) => ({ ...r, checkDigest: `digest-${r.fixtureId}` }));
    const standing = await at(T0 + 2 * HOUR);
    expect(standing).toMatchObject({ run: false, startProbes: false });
    expect(standing.reason).toMatch(/before the grading rules changed/);
    expect(ledger).toHaveLength(1);
    expect(await at(T0 + HOUR + REREAD_MAX_HOLD_MS)).toMatchObject({ run: true });
    expect(ledger[0]).toMatchObject({ verdict: "max_age" });
  });

  it("does not take a version for a baseline when only its failed probes are left", async () => {
    const failed = { kind: "error", result: "error" } as const;
    probeRows = old(30).map(({ checkDigest: _d, ...r }) => {
      void _d;
      return { ...r, ...failed };
    });
    expect(await at(T0)).toMatchObject({ run: true, startProbes: false });
    expect(ledger).toEqual([]);
  });

  it("compares with the most common stale version the probes ever read", async () => {
    probeRows = [...old(30), ...posts(30, 12, T0)];
    const standing = await at(T0 + HOUR, ["from-before-the-stamps/1", OLD]);
    expect(standing.run).toBe(false);
    expect(ledger[0]).toMatchObject({ verdict: "regressed", after: { previous: OLD } });
    // The stale posts that version had are gone (a manual re-read): the hold is ended, once.
    expect(await at(T0 + 2 * HOUR, [])).toMatchObject({ run: true });
    expect(ledger[0]).toMatchObject({ action: "pipeline_reread_released", verdict: "no_baseline" });
    expect(await rereadHoldInForce(new Date(T0 + 3 * HOUR))).toBeUndefined();
    expect(await holdBaseline()).toBeUndefined();
  });

  it("keeps a hold whose turn to regressed could not be recorded, since its clock runs", async () => {
    probeRows = old(30);
    await at(T0);
    probeRows = [...old(30), ...posts(30, 12, T0)];
    appendFails = true;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await at(T0 + HOUR)).toMatchObject({ run: false });
    quiet.mockRestore();
  });

  it("compares with the version the archive is in, not with the one deployed last", async () => {
    // The archive is in OLD. A version in between read worse and was held; this one has its fault.
    const between = posts(30, 12, T0 - 24 * HOUR, { pipeline: "drone-osint-v0/2" });
    probeRows = [...old(30), ...between, ...posts(30, 12, T0)];
    const standing = await at(T0 + HOUR);
    expect(standing.run).toBe(false);
    expect(standing.reason).toMatch(/than under drone-osint-v0\/1: 12 of 30/);
    expect(ledger[0]).toMatchObject({ verdict: "regressed", after: { previous: OLD } });
    expect(await holdBaseline()).toBe(OLD);
  });

  it("lets the re-read run when the hold cannot be recorded, and asks for no probe run", async () => {
    probeRows = old(30);
    appendFails = true;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await at(T0)).toEqual({ run: true, startProbes: false, reason: "" });
    expect(await at(T0 + HOUR)).toEqual({ run: true, startProbes: false, reason: "" });
    quiet.mockRestore();
  });

  it("waits for the probes, asks for a run once, then lets the re-read through when they pass", async () => {
    probeRows = old(30);
    const first = await at(T0);
    expect(first).toMatchObject({ run: false, startProbes: true });
    expect(first.reason).toMatch(/waiting for the known-answer probes/);
    expect(await at(T0 + HOUR)).toMatchObject({ run: false, startProbes: false });
    expect(ledger.map((e) => [e.action, e.verdict])).toEqual([["pipeline_reread_held", "waiting"]]);

    probeRows = [...old(30), ...posts(30, 1, T0 + 2 * HOUR)];
    expect(await at(T0 + 3 * HOUR)).toMatchObject({ run: true });
    expect(ledger[0]).toMatchObject({
      action: "pipeline_reread_released",
      verdict: "passed",
      actor: "probe-brake",
      targetCollection: "dispatches",
      after: { pipeline: PIPELINE_VERSION, previous: OLD, paired: 30, worse: 1 },
    });
    // Released is released: nothing more is read or written for this version.
    probeRows = [...old(30), ...posts(30, 30, T0 + 4 * HOUR)];
    expect(await at(T0 + 5 * HOUR)).toMatchObject({ run: true });
    expect(ledger).toHaveLength(2);
  });

  it("holds the re-read while the probes read worse, tells of it once, and lets go after 7 days", async () => {
    probeRows = [...old(30), ...posts(30, 12, T0)];
    const first = await at(T0 + HOUR);
    expect(first).toMatchObject({ run: false, startProbes: false });
    expect(first.reason).toMatch(/read worse under .* than under drone-osint-v0\/1: 12 of 30/);
    await at(T0 + 2 * HOUR);
    expect(ledger.map((e) => [e.action, e.verdict])).toEqual([
      ["pipeline_reread_held", "regressed"],
    ]);
    expect(await rereadHoldInForce(new Date(T0 + 2 * HOUR))).toEqual({
      pipeline: PIPELINE_VERSION,
      since: iso(T0 + HOUR),
      until: iso(T0 + HOUR + REREAD_MAX_HOLD_MS),
    });

    expect(await at(T0 + HOUR + REREAD_MAX_HOLD_MS)).toMatchObject({ run: true });
    expect(ledger[0]).toMatchObject({ action: "pipeline_reread_released", verdict: "max_age" });
    expect(await rereadHoldInForce(new Date(T0 + 2 * HOUR))).toBeUndefined();
  });

  it("gives up waiting after 36 hours without probe evidence", async () => {
    probeRows = old(30);
    await at(T0);
    expect(await at(T0 + REREAD_WAIT_MS)).toMatchObject({ run: true });
    expect(ledger[0]).toMatchObject({ action: "pipeline_reread_released", verdict: "unprobed" });
  });

  it("ignores another version's hold", async () => {
    ledger = [
      {
        id: "x",
        at: iso(T0 - 100 * HOUR),
        action: "pipeline_reread_held",
        actor: "probe-brake",
        actorKind: "system",
        targetCollection: "dispatches",
        targetId: "archive",
        verdict: "regressed",
        after: { pipeline: OLD },
        reversible: true,
      },
    ];
    expect(await rereadHoldInForce(new Date(T0))).toBeUndefined();
    expect(await holdBaseline()).toBeUndefined();
    probeRows = [...old(30), ...posts(30, 12, T0)];
    expect(await at(T0)).toMatchObject({ run: false });
    expect(await at(T0 + 8 * HOUR)).toMatchObject({ run: false });
  });

  it("switch off: the re-read runs, nothing is read and nothing is written", async () => {
    process.env["PROBE_BRAKE"] = "off";
    probeRows = [...old(30), ...posts(30, 30, T0)];
    expect(await at(T0)).toEqual({ run: true, startProbes: false, reason: "" });
    expect(ledger).toEqual([]);
    expect(await rereadHoldInForce()).toBeUndefined();
    expect(await holdBaseline()).toBeUndefined();
  });

  describe("the sync's re-read", () => {
    const post = (id: string, pipelineVersion: string | undefined): RawDispatch =>
      ({
        id,
        status: "processed",
        text: "a post",
        createdAt: iso(T0 - 100 * HOUR),
        ...(pipelineVersion ? { pipelineVersion } : {}),
      }) as RawDispatch;
    const repo = (list: RawDispatch[]) => {
      const updated: string[] = [];
      const dispatches = {
        list: () => list,
        update: (id: string) => void updated.push(id),
      } as unknown as DispatchRepository;
      return { dispatches, updated };
    };

    it("reads the archive's version from the stale posts", () => {
      expect(
        archiveVersions([
          post("a", OLD),
          post("b", OLD),
          post("c", "drone-osint-v0/2"),
          post("d", undefined),
          post("e", PIPELINE_VERSION),
        ]),
      ).toEqual([OLD, "drone-osint-v0/2"]);
      expect(archiveVersions([post("e", PIPELINE_VERSION)])).toEqual([]);
    });

    it("asks nothing when no post is stale", async () => {
      const { dispatches, updated } = repo([post("e", PIPELINE_VERSION)]);
      probeRows = old(30);
      const start = vi.fn();
      expect(await requeueStaleWhenClear(dispatches, 25, { start })).toEqual({ requeued: 0 });
      expect([updated, ledger, start.mock.calls]).toEqual([[], [], []]);
    });

    it("holds the stale posts, starts one probe run, and hands them back once the probes pass", async () => {
      const { dispatches, updated } = repo([post("a", OLD), post("b", OLD)]);
      probeRows = old(30);
      const start = vi.fn();
      const first = await requeueStaleWhenClear(dispatches, 25, { now: new Date(T0), start });
      expect(first.requeued).toBe(0);
      expect(first.held).toMatch(/waiting for the known-answer probes/);
      await requeueStaleWhenClear(dispatches, 25, { now: new Date(T0 + HOUR), start });
      expect(start).toHaveBeenCalledTimes(1);
      expect(updated).toEqual([]);

      probeRows = [...old(30), ...posts(30, 0, T0 + HOUR)];
      clock = T0 + 2 * HOUR;
      expect(
        await requeueStaleWhenClear(dispatches, 25, { now: new Date(T0 + 2 * HOUR), start }),
      ).toEqual({ requeued: 2 });
      expect(updated.sort()).toEqual(["a", "b"]);
    });

    it("switch off: the stale posts are handed back at once", async () => {
      process.env["PROBE_BRAKE"] = "off";
      const { dispatches, updated } = repo([post("a", OLD)]);
      probeRows = [...old(30), ...posts(30, 30, T0)];
      expect(await requeueStaleWhenClear(dispatches, 25)).toEqual({ requeued: 1 });
      expect(updated).toEqual(["a"]);
      expect(ledger).toEqual([]);
    });
  });

  it("has the probes read first the posts a comparison waits for", async () => {
    probeRows = [
      ...old(4),
      ...posts(2, 0, T0),
      row("fx-9", T0 - HOUR, true),
      row("fx-8", T0 - HOUR, true),
      row("fx-8", T0 + HOUR, true),
    ];
    // Read under the archive's version and not under this one.
    expect(await awaitingPair({ baseline: OLD })).toEqual(new Set(["fx-2", "fx-3"]));
    // Read under this version before a route was applied and not since.
    expect(await awaitingPair({ since: [iso(T0 + HOUR / 2)] })).toEqual(
      new Set(["fx-0", "fx-1", "fx-9"]),
    );
    expect(await awaitingPair({})).toEqual(new Set());

    const fixtures = ["fx-0", "fx-1", "fx-2", "fx-3"].map((id) => ({ id })) as ProbeFixture[];
    const last = new Map([
      ["fx-2", iso(T0)],
      ["fx-3", iso(T0 + HOUR)],
    ]);
    expect(pickProbes(fixtures, last, 3).map((f) => f.id)).toEqual(["fx-0", "fx-1", "fx-2"]);
    expect(pickProbes(fixtures, last, 3, new Set(["fx-3"])).map((f) => f.id)).toEqual([
      "fx-3",
      "fx-0",
      "fx-1",
    ]);
    // Among the waited-for, the posts as written go before their variants.
    const family = ["a", "a~unit", "a~removal", "b", "b~unit", "c"].map((id) => ({
      id,
    })) as ProbeFixture[];
    expect(
      pickProbes(family, new Map(), 4, new Set(family.map((f) => f.id))).map((f) => f.id),
    ).toEqual(["a", "b", "c", "a~removal"]);
    expect(pickProbes(family, new Map(), 3).map((f) => f.id)).toEqual(["a", "a~removal", "a~unit"]);
  });

  it("lets the re-read run when the probes cannot be read", async () => {
    setServerServices({
      backend: { capabilities: { sql: true } } as never,
      probes: {
        ...nullProbeRepo,
        graded: async () => {
          throw new Error("down");
        },
      },
      ledger: { byActions: async () => [] } as never,
    });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await rereadStanding({ baselines: [OLD], now: new Date(T0) })).toMatchObject({
      run: true,
    });
    quiet.mockRestore();
  });

  it("reads a route's effect inside one pipeline version", async () => {
    const route = { appliedAt: iso(T0), model: "model-b", previous: { model: "model-a" } };
    const before = [...posts(30, 0, T0 - HOUR), ...posts(30, 30, T0 - HOUR, { pipeline: OLD })];
    probeRows = [...before, ...posts(30, 9, T0 + HOUR, { route: "model-b" })];
    expect(await shiftSince(route)).toMatchObject({ paired: 30, worse: 9, verdict: "regressed" });
    // A post the routed model could not read, so the heuristic's answer was kept, is its doing.
    probeRows = [...before, ...posts(30, 9, T0 + HOUR, { route: "heuristic" })];
    expect((await shiftSince(route)).verdict).toBe("regressed");
    // A post the replaced pair answered instead is the chain falling through, not the route.
    probeRows = [...before, ...posts(30, 9, T0 + HOUR, { route: "model-a" })];
    expect(await shiftSince(route)).toMatchObject({ paired: 0, verdict: "too_few" });
    probeRows = [...before, ...posts(30, 9, T0 + HOUR, { route: "model-b + model-a" })];
    expect((await shiftSince(route)).paired).toBe(30);
    expect(await pipelineShift([OLD])).toMatchObject({
      baseline: OLD,
      shift: { paired: 30, better: 21 },
    });
    expect(await pipelineShift(["never-probed/1"])).toBeUndefined();
    expect(await pipelineShift([PIPELINE_VERSION])).toBeUndefined();
    expect(await pipelineShift([])).toBeUndefined();
  });

  it("the null repository has nothing a loop could act on", async () => {
    expect(await nullProbeRepo.graded(90)).toEqual([]);
  });
});

describe("the alert for a held re-read", () => {
  const base = { now: new Date(T0), events: [], jobs: [], paused: [], ceilings: [] };
  it("is raised from the state and gone when the state is", () => {
    const alerts = notableAlerts({
      ...base,
      rereadHold: {
        pipeline: PIPELINE_VERSION,
        since: iso(T0 - HOUR),
        until: "2026-12-16T23:00:00.000Z",
      },
    });
    expect(alerts.map((a) => [a.key, a.class, a.link])).toEqual([
      [`alert:reread-held:${PIPELINE_VERSION}`, "alert", "/ledger?kind=pipeline_reread_held"],
    ]);
    expect(alerts[0]!.summary).toContain(PIPELINE_VERSION);
    expect(alerts[0]!.summary).toContain("by 2026-12-16 23:00 UTC at the latest");
    expect(notableAlerts(base)).toEqual([]);
  });
});
