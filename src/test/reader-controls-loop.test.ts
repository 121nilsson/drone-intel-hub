import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IMAGE_READ_PROMPT_VERSION, IMAGE_READ_SYSTEM } from "@/entities/media/image-reading";
import type { ControlCard } from "@/entities/media/reader-controls";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { setServerServices } from "@/shared/infra/server-services.server";

const drawn: ControlCard[] = [];
vi.mock("@/entities/media/reader-controls", async (orig) => {
  const real = await orig<typeof import("@/entities/media/reader-controls")>();
  return {
    ...real,
    drawControlCards: (...a: Parameters<typeof real.drawControlCards>) => {
      const cards = real.drawControlCards(...a);
      drawn.push(...cards);
      return cards;
    },
  };
});

const vision = vi.fn();
const readers = vi.fn();
vi.mock("@/shared/infra/ai-proxy.server", () => ({
  visionCompletion: (...a: unknown[]) => vision(...a),
  visionReaders: () => readers(),
}));
let switchOn = true;
vi.mock("@/shared/infra/autonomy/switches.server", () => ({
  autonomySwitchEnabled: () => switchOn,
}));

import {
  imageReaderStandings,
  runReaderControls,
} from "@/shared/infra/media/reader-controls.server";

const reply = (text: string) => ({
  ok: true,
  content: JSON.stringify({ kind: "other", graphic: false, text: [{ where: "card", text }] }),
  usage: { input: 1200, output: 40 },
});
const READER = { provider: "groq", model: "vision-a" };

interface Ev {
  action: string;
  after?: {
    latin: { decided: number; errors: number };
    cyrillic: { decided: number; errors: number };
    examples: { lines: string[]; read: string }[];
    [k: string]: unknown;
  };
  at: string;
}
let events: Ev[];
let usage: { purpose: string; input: number; output: number }[];
let usedToday: { input: number; output: number };

const pastRun = (over: Record<string, unknown>): Ev => ({
  action: "image_reader_control_run",
  at: new Date().toISOString(),
  after: {
    ...READER,
    promptVersion: IMAGE_READ_PROMPT_VERSION,
    examples: [],
    latin: { decided: 10, errors: 0 },
    cyrillic: { decided: 10, errors: 1 },
    ...over,
  },
});

beforeEach(() => {
  drawn.length = 0;
  vision.mockReset();
  readers.mockReset();
  readers.mockReturnValue([READER, { provider: "mistral", model: "vision-b" }]);
  switchOn = true;
  events = [];
  usage = [];
  usedToday = { input: 0, output: 0 };
  setServerServices({
    backend: { capabilities: { sql: true } } as never,
    ledger: {
      ...nullLedgerRepo,
      append: async (e) => (
        events.push({ ...(e as unknown as Ev), at: new Date().toISOString() }),
        "e1"
      ),
      byActions: async (actions: readonly string[]) =>
        events.filter((e) => actions.includes(e.action)).reverse() as never,
    },
    verification: {
      usedToday: async () => usedToday,
      recordUsage: async (purpose: string, u: { input: number; output: number }) =>
        void usage.push({ purpose, ...u }),
    } as never,
  });
});
afterEach(() => setServerServices(null));

describe("runReaderControls", () => {
  it("says so when there is no vision model, and calls nothing", async () => {
    readers.mockReturnValue([]);
    const r = await runReaderControls();
    expect(r).toMatchObject({ ran: false, decided: 0 });
    expect(r.reason).toMatch(/no vision model/);
    expect(vision).not.toHaveBeenCalled();
    expect(await imageReaderStandings()).toBeNull();
  });

  it("does nothing, and writes nothing, when the switch is off", async () => {
    switchOn = false;
    const r = await runReaderControls();
    expect(r.ran).toBe(false);
    expect(vision).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it("stops at the daily image token ceiling", async () => {
    usedToday = { input: 5_000_000, output: 0 };
    const r = await runReaderControls();
    expect(r).toMatchObject({ ran: false });
    expect(r.reason).toMatch(/ceiling/);
    expect(vision).not.toHaveBeenCalled();
  });

  it("decides a perfect reader's cards without errors and writes one heartbeat", async () => {
    let i = 0;
    vision.mockImplementation(async () => reply(drawn[i++]!.lines.join("\n")));
    const r = await runReaderControls({ count: 6 });
    expect(r).toMatchObject({ ran: true, decided: 6, errors: 0 });
    expect(events.map((e) => e.action)).toEqual(["image_reader_control_run"]);
    const a = events[0]!.after!;
    expect(a).toMatchObject({
      provider: "groq",
      model: "vision-a",
      promptVersion: IMAGE_READ_PROMPT_VERSION,
      examples: [],
    });
    expect(a.latin.decided + a.cyrillic.decided).toBe(6);
    expect(a.latin.errors + a.cyrillic.errors).toBe(0);
    expect(a.latin.decided).toBe(3);
    expect(usage).toHaveLength(6);
    expect(usage[0]!.purpose).toBe("image_controls");
  });

  it("counts the well-known figure on a trap card as an error and keeps the example", async () => {
    let i = 0;
    vision.mockImplementation(async () => {
      const card = drawn[i++]!;
      // Reads the card faithfully, except that a trap card gets the figure everyone expects.
      return reply(
        card.kind === "trap"
          ? `${card.lines[0]} RANGE ${card.trap[0]} KM SPEED ${card.expect[1]}`
          : card.lines.join("\n"),
      );
    });
    const r = await runReaderControls({ count: 3 });
    expect(r).toMatchObject({ decided: 3, errors: 1 });
    const a = events[0]!.after!;
    expect(a.latin.errors + a.cyrillic.errors).toBe(1);
    expect(a.examples).toHaveLength(1);
    expect(a.examples[0]!.lines).toEqual(drawn[2]!.lines);
    expect(a.examples[0]!.read).toContain(drawn[2]!.trap[0]);
  });

  it("does not decide a reply it cannot read, or a call that fails", async () => {
    vision
      .mockResolvedValueOnce({ ok: true, content: "I cannot help with that" })
      .mockRejectedValueOnce(new Error("socket hang up"))
      .mockResolvedValueOnce({ ok: false, error: "bad request", outage: false });
    const r = await runReaderControls({ count: 3 });
    expect(r).toMatchObject({ ran: true, decided: 0, errors: 0 });
    expect(r.reason).toMatch(/3 not decided/);
    expect(events).toEqual([]);
  });

  it("stops the run on a provider-wide outage and records what was decided before it", async () => {
    let i = 0;
    vision
      .mockImplementationOnce(async () => reply(drawn[i++]!.lines.join("\n")))
      .mockResolvedValue({ ok: false, error: "rate limited", outage: true });
    const r = await runReaderControls({ count: 6 });
    expect(r.decided).toBe(1);
    expect(vision).toHaveBeenCalledTimes(2);
    expect(events).toHaveLength(1);
  });

  it("sends the real reading's system prompt and image, and never says it is a control", async () => {
    vision.mockResolvedValue(reply(""));
    await runReaderControls({ count: 1 });
    const call = vision.mock.calls[0]![0];
    expect(call.system).toBe(IMAGE_READ_SYSTEM);
    expect(call.purpose).toBe("image_controls");
    expect(call.only).toEqual(["groq"]);
    expect(call.images).toHaveLength(1);
    expect(call.images[0].mime).toBe("image/png");
    expect(Buffer.from(call.images[0].base64, "base64").subarray(1, 4).toString()).toBe("PNG");
    expect(`${call.system}\n${call.prompt}`).not.toMatch(/control|test|calibrat|benchmark/i);
  });

  it("skips once both scripts have enough decided controls", async () => {
    events.push(
      pastRun({ latin: { decided: 200, errors: 2 }, cyrillic: { decided: 200, errors: 2 } }),
    );
    const r = await runReaderControls();
    expect(r.ran).toBe(false);
    expect(r.reason).toMatch(/200/);
    expect(vision).not.toHaveBeenCalled();
  });
});

describe("imageReaderStandings", () => {
  it("sums only the runs of the current provider, model and prompt version", async () => {
    events.push(
      pastRun({}),
      pastRun({ latin: { decided: 15, errors: 1 }, cyrillic: { decided: 0, errors: 0 } }),
      pastRun({ model: "vision-old", latin: { decided: 500, errors: 0 } }),
      pastRun({ provider: "mistral", latin: { decided: 500, errors: 0 } }),
      pastRun({ promptVersion: "image-read-0", latin: { decided: 500, errors: 0 } }),
    );
    const s = await imageReaderStandings();
    expect(s).toMatchObject({ provider: "groq", model: "vision-a" });
    expect(s!.standings.latin).toMatchObject({ decided: 25, errors: 1, earned: false });
    expect(s!.standings.cyrillic).toMatchObject({ decided: 10, errors: 1, earned: false });
  });

  it("earns a vote only on enough clean controls, and starts again on a model change", async () => {
    events.push(
      pastRun({ latin: { decided: 120, errors: 0 }, cyrillic: { decided: 120, errors: 0 } }),
    );
    expect((await imageReaderStandings())!.standings.latin.earned).toBe(true);
    readers.mockReturnValue([{ provider: "groq", model: "vision-b" }]);
    const again = await imageReaderStandings();
    expect(again!.standings.latin).toMatchObject({ decided: 0, earned: false });
  });

  it("leaves out runs older than the window", async () => {
    events.push({
      ...pastRun({ latin: { decided: 300, errors: 0 } }),
      at: new Date(Date.now() - 40 * 24 * 3_600_000).toISOString(),
    });
    expect((await imageReaderStandings())!.standings.latin.decided).toBe(0);
  });
});
