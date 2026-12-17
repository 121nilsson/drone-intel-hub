import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notableAlerts } from "@/entities/ops/notable";
import type { ProbeRow } from "@/shared/contracts/probe-repo";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import {
  MIN_PAIRED_POSTS,
  pairedShift,
  routeNames,
  signTestP,
} from "@/shared/infra/evaluation/probe-standing";
import { pipelineShift, shiftSince } from "@/shared/infra/evaluation/probe-standing.server";
import {
  holdInForce,
  REREAD_MAX_HOLD_MS,
  REREAD_WAIT_MS,
  rereadDecision,
  type HoldEvent,
} from "@/shared/infra/evaluation/reread-hold";
import { rereadHoldInForce, rereadStanding } from "@/shared/infra/evaluation/reread-hold.server";
import { PIPELINE_VERSION } from "@/shared/infra/ingest/pipeline-version";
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
  checkDigest: `digest-${fixture}`,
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

  it("leaves out an errored probe and a row with no digest", () => {
    const after = posts(25, 25, T0 + HOUR).map((r, i): ProbeRow => {
      if (i < 3) return { ...r, kind: "error", result: "error" };
      if (i < 5) return { ...r, checkDigest: undefined as never };
      return r;
    });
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
    expect(holdInForce(events)).toBeUndefined();
  });

  it("is in force only while the probes call the version worse", () => {
    expect(holdInForce([])).toBeUndefined();
    expect(holdInForce([held(T0)])).toBeUndefined();
    expect(holdInForce([held(T0), held(T0 + HOUR, "regressed")])).toEqual({
      since: iso(T0 + HOUR),
    });
  });
});

describe("the hold against the ledger and the probe results", () => {
  let probeRows: ProbeRow[];
  let ledger: AutonomyEvent[];
  let clock: number;

  beforeEach(() => {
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

  const at = (ms: number) => {
    clock = ms;
    return rereadStanding(new Date(ms));
  };
  const old = (n: number) => posts(n, 0, T0 - 48 * HOUR, { pipeline: OLD });

  it("lets the re-read run, writing nothing, when no version before this one was probed", async () => {
    probeRows = posts(30, 30, T0);
    expect(await at(T0)).toMatchObject({ run: true, startProbes: false });
    expect(ledger).toEqual([]);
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
    expect(await rereadHoldInForce()).toEqual({
      pipeline: PIPELINE_VERSION,
      since: iso(T0 + HOUR),
    });

    expect(await at(T0 + HOUR + REREAD_MAX_HOLD_MS)).toMatchObject({ run: true });
    expect(ledger[0]).toMatchObject({ action: "pipeline_reread_released", verdict: "max_age" });
    expect(await rereadHoldInForce()).toBeUndefined();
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
    expect(await rereadHoldInForce()).toBeUndefined();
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
    expect(await rereadStanding(new Date(T0))).toMatchObject({ run: true });
    quiet.mockRestore();
  });

  it("reads a route's effect inside one pipeline version, from the posts its model answered", async () => {
    probeRows = [
      ...posts(30, 0, T0 - HOUR),
      ...posts(30, 30, T0 - HOUR, { pipeline: OLD }),
      ...posts(30, 9, T0 + HOUR, { route: "model-b" }),
    ];
    expect(await shiftSince(iso(T0), "model-b")).toMatchObject({
      paired: 30,
      worse: 9,
      verdict: "regressed",
    });
    expect((await shiftSince(iso(T0), "model-c")).verdict).toBe("too_few");
    expect(await pipelineShift()).toMatchObject({ previous: OLD });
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
      rereadHold: { pipeline: PIPELINE_VERSION, since: iso(T0 - HOUR) },
    });
    expect(alerts.map((a) => [a.key, a.class, a.link])).toEqual([
      [`alert:reread-held:${PIPELINE_VERSION}`, "alert", "/ledger?kind=pipeline_reread_held"],
    ]);
    expect(alerts[0]!.summary).toContain(PIPELINE_VERSION);
    expect(notableAlerts(base)).toEqual([]);
  });
});
