import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTROL_POSTS } from "@/entities/incident/reader-control-posts";
import type { ControlAnswer } from "@/entities/incident/reader-controls";
import type { IncidentPost } from "@/entities/incident/reading";
import type { IncidentReading, IncidentReadRepo } from "@/shared/contracts/incidents";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import { setServerServices } from "@/shared/infra/server-services.server";

const chat = vi.hoisted(() => vi.fn());
vi.mock("@/shared/infra/ai-proxy.server", () => ({ chatCompletionOnce: chat }));
vi.mock("@/shared/infra/ai-providers", () => ({
  getAvailableProviders: () => [{ name: "relay" }],
  getProviderModel: () => "small-1",
}));

import {
  incidentReaderStatus,
  putBackIncidents,
  runIncidentReading,
  takeBackIncidents,
} from "@/shared/infra/incidents/reader.server";
import { incidentsChanged } from "@/shared/infra/incidents/incidents.server";
import { switchesReport } from "@/shared/infra/autonomy/switches-report.server";
import { setStoredSwitch, storedSwitch } from "@/shared/infra/autonomy/stored-switches.server";

const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const day = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
const post = (id: string, text: string, age = 0): IncidentPost => ({
  id,
  text,
  status: "processed",
  droneIds: [],
  publishedAt: day(age),
  createdAt: day(age),
});

/** An in-memory double of the ports the reader uses. */
function world() {
  const posts: IncidentPost[] = [];
  const readings = new Map<string, IncidentReading>();
  const attempts = new Map<string, number>();
  const answers = new Map<string, ControlAnswer>();
  const events: AutonomyEvent[] = [];
  const slots = new Map<string, unknown>();
  const usage: Record<string, { input: number; output: number }> = {};
  const state = { queued: 0, failSave: false, reread: false };
  const incidentReads: IncidentReadRepo = {
    available: true,
    unread: async (_v, since, { maxAttempts }) =>
      posts.filter(
        (p) =>
          p.createdAt >= since &&
          (state.reread || !readings.has(p.id)) &&
          (attempts.get(p.id) ?? 0) < maxAttempts,
      ),
    queued: async () => state.queued,
    inForce: async () =>
      [...readings.values()]
        .filter((r) => !r.withdrawnAt)
        .map((reading) => ({
          reading,
          post: { ...posts.find((p) => p.id === reading.postId)!, sourceName: "s", url: "u" },
        })),
    raidPosts: async () => [],
    coverage: async () => [],
    save: async (r) => {
      if (state.failSave) throw new Error("disk full");
      const before = readings.get(r.postId)?.items ?? [];
      readings.set(r.postId, r);
      state.reread = false;
      return before;
    },
    noteUnreadable: async (id) => void attempts.set(id, (attempts.get(id) ?? 0) + 1),
    withdraw: async (refs, reason, at) =>
      refs.filter(({ postId, run }) => {
        const r = readings.get(postId);
        if (!r || r.run !== run || r.withdrawnAt) return false;
        readings.set(postId, { ...r, withdrawnAt: at, withdrawnReason: reason });
        return true;
      }),
    restore: async (refs, at) =>
      refs.filter(({ postId, run }) => {
        const r = readings.get(postId);
        if (!r?.withdrawnAt || r.run !== run) return false;
        const { withdrawnAt: _a, withdrawnReason: _r, ...rest } = r;
        readings.set(postId, { ...rest, putBackAt: at });
        return true;
      }),
    controlAnswers: async () => [...answers.values()],
    saveControlAnswer: async (_r, a) => void answers.set(a.controlId, a),
  };
  /** What the main extraction has filed: a system with one event per post id. */
  const extracted: string[] = [];
  setServerServices({
    incidentReads,
    backend: {
      documents: async () => ({
        load: async () => [
          {
            doc: {
              id: "geran",
              name: "Geran",
              aliases: [],
              reportedEvents: extracted.map((sourceId) => ({
                kind: "strike",
                country: "UA",
                sources: [
                  { sourceId, source: "S · u", evidence: "Geran hit", publishedAt: day(0) },
                ],
              })),
            },
          },
        ],
      }),
    } as never,
    syncState: {
      readSlots: async (names) =>
        names
          .filter((n) => slots.has(n))
          .map((name) => ({ name, lastSync: new Date(NOW), lastResult: slots.get(name) })),
      writeSlot: async (name, result) => {
        slots.set(name, result);
        return true;
      },
    },
    verification: {
      usedToday: async ([p]: readonly string[]) => usage[p!] ?? { input: 0, output: 0 },
      recordUsage: async (p: string, u: { input: number; output: number }) => {
        const before = usage[p] ?? { input: 0, output: 0 };
        usage[p] = { input: before.input + u.input, output: before.output + u.output };
      },
    } as never,
    ledger: {
      append: async (r: object) => {
        const id = `e${events.length}`;
        events.unshift({ ...r, id, at: new Date(NOW).toISOString() } as AutonomyEvent);
        return id;
      },
      pruneHeartbeats: async () => {},
      markReversed: async (by: string, applied: string, _c: string, target: string) => {
        const e = events.find(
          (x) => x.action === applied && x.targetId === target && !x.reversedBy,
        );
        if (e) e.reversedBy = by;
      },
      page: async (q: { actions?: readonly string[]; target?: string }) => ({
        events: events.filter((e) => q.actions?.includes(e.action) && e.targetId === q.target),
        nextCursor: null,
      }),
    } as never,
  });
  return { posts, readings, attempts, answers, events, usage, state, extracted };
}

const reply = (incidents: unknown[]) => ({
  ok: true,
  content: JSON.stringify({ incidents }),
  provider: "relay",
  model: "small-1",
  usage: { input: 700, output: 300 },
});
const strike = (place: string, date?: string) => ({
  kind: "strike",
  weapon: "drone",
  place,
  country: "UA",
  date,
  quote: place,
});

/** Right on every control; on other posts, whatever `answer` says. */
function model(answer: (prompt: string) => unknown = () => reply([])) {
  chat.mockImplementation(async ({ prompt }: { prompt: string }) => {
    const control = CONTROL_POSTS.find((c) => prompt.includes(c.text));
    if (!control) return answer(prompt);
    return reply(control.expect.map((e) => ({ ...strike(e.place), kind: e.kind })));
  });
}

let w: ReturnType<typeof world>;
const ODESA = post("a", "Drones attacked Odesa overnight.");

beforeEach(async () => {
  w = world();
  await setStoredSwitch("incident_reading", true);
  model((p) => reply(p.includes("Odesa") ? [strike("Odesa")] : []));
});
afterEach(() => {
  setServerServices(null);
  vi.unstubAllEnvs();
  chat.mockReset();
});

const run = () => runIncidentReading({ now: NOW });
const kinds = () => w.events.map((e) => e.action);

describe("the switch", () => {
  it("is off until pressed, and each press is a ledger row", async () => {
    await setStoredSwitch("incident_reading", false);
    expect(await storedSwitch("incident_reading")).toMatchObject({
      on: false,
      offBecause: "not_switched_on",
    });
    expect(kinds()).toEqual(["switch_changed", "switch_changed"]);
    expect(w.events[0]).toMatchObject({ before: { on: true }, after: { on: false } });
    expect(await run()).toMatchObject({ ran: false, reason: "incident reading is off" });
    expect(chat).not.toHaveBeenCalled();
  });

  it("cannot be turned on over the environment's off, and only it has a button", async () => {
    vi.stubEnv("INCIDENT_READING", " OFF ");
    expect(await setStoredSwitch("incident_reading", true)).toMatchObject({
      on: false,
      offBecause: "environment",
    });
    expect((await run()).ran).toBe(false);
    await expect(setStoredSwitch("autocorrect", false)).rejects.toThrow(/no button/);
    await expect(setStoredSwitch("constructor", false)).rejects.toThrow(/no button/);
  });
});

describe("a setting that cannot be read", () => {
  it("runs nothing, and hides no other switch", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    setServerServices({
      incidentReads: { available: true } as never,
      syncState: {
        readSlots: async () => Promise.reject(new Error("connection refused")),
        writeSlot: async () => false,
      },
    });
    await expect(run()).rejects.toThrow("connection refused");
    expect(chat).not.toHaveBeenCalled();
    const { switches } = await switchesReport();
    expect(switches.length).toBeGreaterThan(40);
    expect(switches.find((s) => s.name === "autocorrect")!.on).toBe(true);
    expect(switches.find((s) => s.name === "incident_reading")).toMatchObject({
      on: false,
      button: { offBecause: "unreadable" },
    });
    vi.restoreAllMocks();
  });
});

describe("the gate", () => {
  it("asks every control first and then reads", async () => {
    w.posts.push(ODESA);
    const r = await run();
    expect(chat).toHaveBeenCalledTimes(CONTROL_POSTS.length + 1);
    expect(r).toMatchObject({ ran: true, read: 1, incidents: 1 });
    expect(chat.mock.calls.every(([d]) => d.provider === "relay" && d.model === "small-1")).toBe(
      true,
    );
  });

  it("writes nothing for a reader that invents incidents, and says so", async () => {
    w.posts.push(ODESA);
    chat.mockImplementation(async ({ prompt }: { prompt: string }) =>
      reply(
        prompt.includes("Астане")
          ? [strike("Астане")]
          : prompt.includes("Краматорську")
            ? [strike("Краматорську")]
            : [],
      ),
    );
    const r = await run();
    expect(r.read).toBe(0);
    expect(r.reason).toContain("2 invented on 12 traps");
    expect(w.readings.size).toBe(0);
    expect((await incidentReaderStatus(NOW)).stopped).toContain("below the bar");
    expect(kinds()[0]).toBe("incident_reading_run");
  });

  it("gives up after three control replies it cannot read, each counted as output", async () => {
    chat.mockResolvedValue({ ok: false, error: "Invalid provider response", outage: false });
    const r = await run();
    expect(r.reason).toContain("3 control replies could not be read");
    expect(chat).toHaveBeenCalledTimes(3);
    expect(w.usage["incident_read"]!.output).toBe(15_000);
  });

  it("asks no more controls once the run's time is up", async () => {
    const clock = vi.spyOn(Date, "now");
    let calls = 0;
    model();
    const answer = chat.getMockImplementation()!;
    chat.mockImplementation(async (d) => {
      clock.mockReturnValue(NOW + ++calls * 5 * 60_000);
      return answer(d);
    });
    clock.mockReturnValue(NOW);
    try {
      expect((await run()).reason).toBe("time limit reached");
    } finally {
      clock.mockRestore();
    }
    expect(chat).toHaveBeenCalledTimes(2);
    expect(w.answers.size).toBe(2);
  });

  it("stops at an outage without spending an attempt", async () => {
    w.posts.push(ODESA);
    chat.mockResolvedValue({ ok: false, error: "503", outage: true });
    const r = await run();
    expect(r.reason).toContain("model unavailable");
    expect(chat).toHaveBeenCalledTimes(1);
    expect(w.attempts.size).toBe(0);
    expect(w.answers.size).toBe(0);
  });
});

describe("reading", () => {
  beforeEach(async () => {
    await run();
    w.events.length = 0;
    for (const k of Object.keys(w.usage)) delete w.usage[k];
    chat.mockClear();
  });

  it("reads each post once, new before old, the archive on its own budget", async () => {
    w.posts.push(post("old", "Drones attacked Odesa again.", 10), ODESA);
    const r = await run();
    expect(r).toMatchObject({ read: 1, backfilled: 1, incidents: 2 });
    expect(chat.mock.calls[0]![0].prompt).toContain(ODESA.text);
    expect(Object.keys(w.usage).sort()).toEqual(["incident_backfill", "incident_read"]);
    expect(w.events[0]).toMatchObject({
      action: "incidents_read",
      reversible: true,
      after: {
        readings: [{ postId: "a" }, { postId: "old" }],
        incidents: 2,
        provider: "relay",
        model: "small-1",
      },
    });
    await run();
    expect(chat).toHaveBeenCalledTimes(2);
  });

  it("reads the posts behind the main extraction's events before the rest of the archive", async () => {
    incidentsChanged();
    w.extracted.push("behind");
    w.posts.push(
      post("newer", "Drones attacked Odesa again.", 5),
      post("behind", "Drones attacked Kharkiv.", 10),
    );
    await run();
    expect(chat.mock.calls.map(([d]) => d.prompt.includes("Kharkiv"))).toEqual([true, false]);
  });

  it("puts a post it found nothing in on the record, so that can be undone too", async () => {
    w.posts.push(post("empty", "Drones attacked, said the minister."));
    expect(await run()).toMatchObject({ read: 1, incidents: 0 });
    const row = w.events[0]!;
    expect(row).toMatchObject({
      action: "incidents_read",
      after: { readings: [{ postId: "empty" }] },
    });
    expect(await takeBackIncidents(row.targetId)).toMatchObject({ withdrawn: true });
    expect(w.readings.get("empty")!.withdrawnAt).toBeTruthy();
  });

  it("leaves the archive while the ordinary queue is long", async () => {
    w.posts.push(post("old", "Drones attacked Odesa again.", 10));
    w.state.queued = 31;
    expect((await run()).reason).toContain("31 queued");
    expect(chat).not.toHaveBeenCalled();
    expect(await incidentReaderStatus(NOW)).toMatchObject({ backfillLeft: 1, queued: 31 });
  });

  it("stops at the daily ceiling", async () => {
    w.posts.push(ODESA);
    vi.stubEnv("INCIDENT_DAILY_OUTPUT_TOKENS", "4000");
    expect((await run()).reason).toContain("ceiling");
    expect(chat).not.toHaveBeenCalled();
  });

  it("says that new posts have stopped also when the archive has", async () => {
    w.posts.push(ODESA, post("old", "Drones attacked Odesa again.", 10));
    vi.stubEnv("INCIDENT_DAILY_OUTPUT_TOKENS", "4000");
    vi.stubEnv("INCIDENT_BACKFILL_DAILY_OUTPUT_TOKENS", "4000");
    const { reason } = await run();
    expect(reason).toMatch(/^new posts: daily .*; the archive: daily /);
  });

  it("reads the archive when a new post is refused for the day", async () => {
    w.posts.push(ODESA, post("old", "Drones attacked Odesa again.", 10));
    chat.mockResolvedValueOnce({ ok: false, error: "deferred", outage: true, loopSpent: true });
    const r = await run();
    expect(r).toMatchObject({ read: 0, backfilled: 1 });
    expect(r.reason).toContain("new posts: its share");
  });

  it("goes on with the archive when new posts have used their tokens", async () => {
    w.posts.push(ODESA, post("old", "Drones attacked Odesa again.", 10));
    vi.stubEnv("INCIDENT_DAILY_OUTPUT_TOKENS", "4000");
    expect(await run()).toMatchObject({ read: 0, backfilled: 1 });
    expect([...w.readings.keys()]).toEqual(["old"]);
  });

  it("counts a failed reply as output, so garbage cannot pass the ceiling", async () => {
    vi.stubEnv("INCIDENT_DAILY_OUTPUT_TOKENS", "12000");
    for (let i = 0; i < 9; i++) w.posts.push(post(`g${i}`, "Drones attacked Odesa."));
    chat.mockResolvedValue({ ok: false, error: "Invalid provider response", outage: false });
    const r = await run();
    expect(r).toMatchObject({ unreadable: 2 });
    expect(r.reason).toContain("ceiling");
    expect(w.usage["incident_read"]!.output).toBe(10_000);
  });

  it.each([
    ["reported", async () => ({ ok: false, error: "Provider timeout", outage: false })],
    ["a 408", async () => ({ ok: false, error: "Provider timeout (408)", outage: false })],
    ["thrown", async () => Promise.reject(new DOMException("late", "TimeoutError"))],
  ])("stops at a timeout (%s), spends no attempt, and lets others go first", async (how, late) => {
    const slow = post(`slow ${how}`, "Drones attacked Kharkiv.");
    w.posts.push(slow, post("next", "Drones attacked Odesa.", 1));
    model((p) => (p.includes("Kharkiv") ? late() : reply([strike("Odesa")])));
    expect(await run()).toMatchObject({ read: 0, reason: "the model did not answer in time" });
    expect(w.attempts.size).toBe(0);
    expect(await run()).toMatchObject({ read: 1 });
    expect([...w.readings.keys()]).toEqual(["next"]);
    // The post itself is asked about again later, not given up.
    model(() => reply([strike("Kharkiv")]));
    await runIncidentReading({ now: NOW + 4 * 3_600_000 });
    expect(w.readings.has(slow.id)).toBe(true);
  });

  it("asks three times about a post whose reply cannot be read, then no more", async () => {
    w.posts.push(ODESA);
    model(() => ({ ...reply([]), content: '{"answer":"none"}' }));
    for (let i = 0; i < 5; i++) await run();
    expect(chat).toHaveBeenCalledTimes(3);
    expect(w.readings.size).toBe(0);
  });

  it("fails when an answer cannot be stored", async () => {
    w.posts.push(ODESA);
    w.state.failSave = true;
    await expect(run()).rejects.toThrow("disk full");
  });

  it("withdraws a reading dated after its post, until the owner puts it back", async () => {
    w.posts.push(post("late", "Drones attacked Odesa on 20 January 2027."));
    model(() => reply([strike("Odesa", "20 January 2027")]));
    expect((await run()).withdrawn).toBe(1);
    const row = w.events.find((e) => e.action === "incidents_withdrawn")!;
    expect(row.reason).toContain("2027-01-20");
    expect(w.readings.get("late")!.withdrawnAt).toBeTruthy();
    expect(await putBackIncidents(row.targetId)).toMatchObject({ withdrawn: true });
    expect(row.reversedBy).toBe("incidents_put_back");
    expect((await run()).withdrawn).toBe(0);
    expect(w.readings.get("late")!.withdrawnAt).toBeUndefined();
  });

  it("undoes a run without touching what a later run read in the same post", async () => {
    w.posts.push(ODESA);
    await run();
    const first = w.events[0]!.targetId;
    w.state.reread = true;
    model(() => reply([]));
    await runIncidentReading({ now: NOW + 900_000 });
    const second = w.events[0]!;
    // An answer that became empty is a change like any other.
    expect(second).toMatchObject({
      action: "incidents_read",
      before: { replaced: [{ postId: "a", items: [{ place: "Odesa" }] }] },
      after: { incidents: 0, readings: [{ postId: "a", run: second.targetId }] },
    });
    expect((await takeBackIncidents(first)).withdrawn).toBe(false);
    expect(w.readings.get("a")!.withdrawnAt).toBeUndefined();
    expect((await takeBackIncidents(second.targetId)).withdrawn).toBe(true);
    expect((await putBackIncidents(first)).withdrawn).toBe(false);
  });

  it("takes a run back, puts it back, and takes it back again", async () => {
    w.posts.push(ODESA);
    await run();
    const { targetId } = w.events[0]!;
    expect((await takeBackIncidents(targetId)).withdrawn).toBe(true);
    expect(w.events.find((e) => e.action === "incidents_read")!.reversedBy).toBeTruthy();
    expect((await takeBackIncidents(targetId)).withdrawn).toBe(false);
    await run();
    expect(chat).toHaveBeenCalledTimes(1);
    expect((await putBackIncidents(targetId)).withdrawn).toBe(true);
    expect(w.readings.get("a")!.withdrawnAt).toBeUndefined();
    expect((await takeBackIncidents(targetId)).withdrawn).toBe(true);
    expect(w.events.find((e) => e.action === "incidents_put_back")!.reversedBy).toBeTruthy();
  });
});
