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
  const state = { queued: 0, failSave: false };
  const incidentReads: IncidentReadRepo = {
    available: true,
    unread: async (_v, since, { maxAttempts }) =>
      posts.filter(
        (p) =>
          p.createdAt >= since && !readings.has(p.id) && (attempts.get(p.id) ?? 0) < maxAttempts,
      ),
    queued: async () => state.queued,
    inForce: async () =>
      [...readings.values()]
        .filter((r) => !r.withdrawnAt && r.items.length)
        .map((reading) => ({
          reading,
          post: { ...posts.find((p) => p.id === reading.postId)!, sourceName: "s", url: "u" },
        })),
    save: async (r) => {
      if (state.failSave) throw new Error("disk full");
      readings.set(r.postId, r);
    },
    noteUnreadable: async (id) => void attempts.set(id, (attempts.get(id) ?? 0) + 1),
    withdraw: async (ids, reason, at) =>
      ids.filter((id) => {
        const r = readings.get(id);
        if (!r || r.withdrawnAt) return false;
        readings.set(id, { ...r, withdrawnAt: at, withdrawnReason: reason });
        return true;
      }),
    restore: async (ids, at) =>
      ids.filter((id) => {
        const r = readings.get(id);
        if (!r?.withdrawnAt) return false;
        const { withdrawnAt: _a, withdrawnReason: _r, ...rest } = r;
        readings.set(id, { ...rest, putBackAt: at });
        return true;
      }),
    controlAnswers: async () => [...answers.values()],
    saveControlAnswer: async (_r, a) => void answers.set(a.controlId, a),
  };
  setServerServices({
    incidentReads,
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
  return { posts, readings, attempts, answers, events, usage, state };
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
      after: { postIds: ["a", "old"], incidents: 2, provider: "relay", model: "small-1" },
    });
    await run();
    expect(chat).toHaveBeenCalledTimes(2);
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
