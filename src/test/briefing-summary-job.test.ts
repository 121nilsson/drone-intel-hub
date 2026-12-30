// @vitest-environment jsdom
import { existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { SEED_DRONES } from "@/entities/drone/seed";
import type { StorageBackend } from "@/shared/contracts/backend";
import {
  BRIEFING_SUMMARY_TASK,
  BRIEFING_SUMMARY_TIME,
  parseBriefingSummaryStored,
} from "@/shared/contracts/briefing-summary";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import { nullBriefingRepo } from "@/shared/infra/null-repos/briefing";
import { setServerServices } from "@/shared/infra/server-services.server";
import { incident, place } from "./incident-ui-fixtures";
import { briefingSummaryOutcome } from "@/shared/infra/task-runs.server";

const ai = vi.hoisted(() => ({ hasKey: true, chat: vi.fn(), incidents: vi.fn() }));
vi.mock("@/shared/infra/ai-proxy.server", () => ({ chatCompletionOnce: ai.chat }));
vi.mock("@/shared/infra/provider-env.server", () => ({
  readProviderEnvConfig: async () => ({ hasKey: ai.hasKey, tier2Model: "m" }),
}));
vi.mock("@/shared/infra/incidents/incidents.server", () => ({ incidentOverview: ai.incidents }));
const {
  BRIEFING_ATTEMPTS,
  briefingSummaryAnswer,
  readSharedBriefingSummary,
  runBriefingSummary,
  writeSharedBriefingSummary,
} = await import("@/shared/infra/briefing-summary.server");

const TEXT = "## Headline\n- The week in short.";
const YEAR_OLD = { summary: "The summary of last year.", generatedAt: 1_700_000_000_000 };
const system = SEED_DRONES[0]!;
/** Merged into it since the post was filed: the post still holds this id. */
const merged = { ...SEED_DRONES[1]!, mergedInto: system.id };

const post = (): RawDispatch =>
  ({
    id: "p1",
    sourceId: "s1",
    sourceName: "Militarnyi",
    url: "https://example.org/1",
    text: "The post of the week.",
    status: "processed",
    droneIds: [merged.id],
    createdAt: new Date(Date.now() - 3_600_000).toISOString(),
  }) as unknown as RawDispatch;

function setup({ stored = undefined as unknown, posts = [post()], sql = true } = {}) {
  const db = { value: stored, writes: 0 };
  const rows = (docs: unknown[]) => docs.map((doc) => ({ doc, rev: 1 }));
  const documents = {
    load: async (c: string) => rows(c === "drones" ? [system, merged] : posts),
  } as unknown as ServerDocumentStore;
  setServerServices({
    backend: {
      kind: sql ? "postgres" : "none",
      capabilities: { revisions: true, sql },
      serverStorage: sql,
      documents: async () => documents,
      archiveCounts: async () => null,
    } satisfies StorageBackend,
    briefing: {
      readSummary: async () => db.value,
      writeSummary: async (entry) => {
        db.value = entry;
        db.writes++;
      },
    },
  });
  return db;
}

const wait = vi.fn(async () => {});

beforeEach(() => {
  ai.hasKey = true;
  ai.chat.mockReset().mockResolvedValue({ ok: true, content: `  ${TEXT}\n` });
  ai.incidents.mockReset().mockResolvedValue({ incidents: [] });
  wait.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  setServerServices(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("reading the briefing's summary", () => {
  it("gives the stored one whatever its age, and never writes one", async () => {
    const db = setup({ stored: YEAR_OLD });
    const server = { status: "server", canWrite: true, daily: true };
    expect(await briefingSummaryAnswer()).toEqual({ ...server, stored: YEAR_OLD });
    db.value = undefined;
    expect(await briefingSummaryAnswer()).toEqual({ ...server, stored: null });
    expect(ai.chat).not.toHaveBeenCalled();
    expect(db.writes).toBe(0);
  });

  it("says when no job will write the next one, and when the server cannot write at all", async () => {
    setup({ stored: YEAR_OLD });
    vi.stubEnv("BRIEFING_SUMMARY", "off");
    expect(await briefingSummaryAnswer()).toMatchObject({ canWrite: true, daily: false });
    vi.unstubAllEnvs();
    ai.hasKey = false;
    expect(await briefingSummaryAnswer()).toMatchObject({ canWrite: false, daily: false });
    setup({ sql: false });
    expect(await briefingSummaryAnswer()).toEqual({ status: "no_db" });
  });

  it("reads one stored before the job, and nothing from a broken row", () => {
    expect(parseBriefingSummaryStored({ ...YEAR_OLD, contextFingerprint: "f" })).toEqual(YEAR_OLD);
    expect(parseBriefingSummaryStored({ summary: "x" })).toBeNull();
    expect(parseBriefingSummaryStored(undefined)).toBeNull();
  });

  it("finds nothing through the null adapter", async () => {
    expect(await nullBriefingRepo.readSummary()).toBeUndefined();
  });
});

describe("the daily job", () => {
  it("writes the week as it is stored, over the summary at hand", async () => {
    const db = setup({ stored: YEAR_OLD });
    const before = Date.now();
    ai.incidents.mockResolvedValue({
      incidents: [incident({ kind: "strike", place: place(), systems: [] })],
    });
    const r = await runBriefingSummary({ wait });
    expect(r).toEqual({ ran: true, reason: "ok", chars: TEXT.length, attempts: 1 });
    const { prompt, purpose } = ai.chat.mock.calls[0]![0] as { prompt: string; purpose: string };
    expect(purpose).toBe("briefing");
    expect(prompt).toContain("1 drone-related reports from 1 outlets");
    expect(prompt).toContain(`${system.name} (1 reports, 1 outlets)`);
    expect(prompt).toContain("Kramatorsk");
    expect(ai.incidents.mock.calls[0]![0]).toBe(7);
    expect(prompt).toContain("The post of the week.");
    const now = await readSharedBriefingSummary();
    expect(now?.summary).toBe(TEXT);
    expect(now?.generatedAt).toBeGreaterThanOrEqual(before);
    expect(db.writes).toBe(1);
  });

  it("writes without the incidents when they cannot be read", async () => {
    const db = setup();
    ai.incidents.mockRejectedValue(new Error("no table"));
    expect((await runBriefingSummary({ wait })).ran).toBe(true);
    expect(db.writes).toBe(1);
  });

  it("tries again after a failure", async () => {
    setup();
    ai.chat.mockResolvedValueOnce({ ok: false, error: "down" });
    const r = await runBriefingSummary({ wait });
    expect(r.attempts).toBe(2);
    expect(wait).toHaveBeenCalledTimes(1);
    expect(briefingSummaryOutcome(r).summary).toContain("on attempt 2");
  });

  it("fails the run and keeps the old text when no attempt gives a summary", async () => {
    const db = setup({ stored: YEAR_OLD });
    ai.chat.mockResolvedValue({ ok: true, content: " too short " });
    await expect(runBriefingSummary({ wait })).rejects.toThrow("unusable reply");
    expect(ai.chat).toHaveBeenCalledTimes(BRIEFING_ATTEMPTS);
    expect(db.value).toEqual(YEAR_OLD);
  });

  it("skips a week with no report, asks once and keeps the old text", async () => {
    const db = setup({ stored: YEAR_OLD, posts: [] });
    const r = await runBriefingSummary({ wait });
    expect(r).toMatchObject({ ran: false });
    expect(r.reason).toContain("no analysed report");
    expect(wait).not.toHaveBeenCalled();
    expect(ai.chat).not.toHaveBeenCalled();
    expect(db.value).toEqual(YEAR_OLD);
  });

  it("does nothing with the switch off, without a database or without a provider", async () => {
    const db = setup();
    vi.stubEnv("BRIEFING_SUMMARY", "off");
    expect(await runBriefingSummary({ wait })).toMatchObject({
      ran: false,
      reason: "switched off",
    });
    vi.unstubAllEnvs();
    ai.hasKey = false;
    expect((await runBriefingSummary({ wait })).ran).toBe(false);
    ai.hasKey = true;
    setup({ sql: false });
    expect((await runBriefingSummary({ wait })).ran).toBe(false);
    expect(ai.chat).not.toHaveBeenCalled();
    expect(db.writes).toBe(0);
  });

  it("is one call for all who ask while it is written", async () => {
    const db = setup();
    const [a, b] = await Promise.all([writeSharedBriefingSummary(), writeSharedBriefingSummary()]);
    expect(a).toEqual(b);
    expect(ai.chat).toHaveBeenCalledTimes(1);
    expect(db.writes).toBe(1);
  });

  it("runs at the time the page states, and its task file exists", () => {
    const t = SCHEDULED_TASKS.find((x) => x.name === BRIEFING_SUMMARY_TASK)!;
    const [minute, hour, ...days] = t.cron.split(" ");
    expect(days).toEqual(["*", "*", "*"]);
    expect(`${hour!.padStart(2, "0")}:${minute!.padStart(2, "0")} UTC`).toBe(BRIEFING_SUMMARY_TIME);
    expect(existsSync("tasks/briefing/summary.ts")).toBe(true);
  });
});
