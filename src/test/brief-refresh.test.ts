import { existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drone } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import { DocumentConflictError, type ServerDocumentStore } from "@/shared/contracts/store";
import { AUTONOMY_SWITCH_NAMES } from "@/shared/infra/autonomy/switches.server";
import {
  briefStatus,
  openNextChecks,
  parseBriefReply,
  readBriefReply,
} from "@/shared/infra/dossier-brief";
import { buildSystemEvidenceDigest } from "@/shared/infra/system-evidence-digest";
import { nullVerificationRepo } from "@/shared/infra/null-repos/verification";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";

const model = vi.hoisted(() => ({
  reply: "",
  calls: 0,
  prompts: [] as string[],
  outage: false,
  used: { input: 0, output: 0 },
  recorded: [] as Array<{ purpose: string; input: number; output: number }>,
}));
vi.mock("@/shared/infra/ai-proxy.server", () => ({
  chatCompletionOnce: async (d: { prompt: string }) => {
    model.calls++;
    model.prompts.push(d.prompt);
    if (model.outage) return { ok: false, error: "down", outage: true };
    return { ok: true, content: model.reply, usage: { input: 100, output: 50 } };
  },
}));
vi.mock("@/shared/infra/provider-env.server", () => ({
  readProviderEnvConfig: async () => ({ hasKey: true, tier2Model: "m" }),
}));
const { runBriefRefresh, briefQueue } = await import("@/shared/infra/catalog/brief-refresh.server");

const NOW = new Date("2026-12-11T12:00:00Z");
const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

const drone = (id: string, over: Partial<Drone> = {}, reportedDaysAgo = 30): Drone =>
  ({
    id,
    name: id.toUpperCase(),
    aliases: [],
    domain: "Air",
    origin: "IR",
    operators: [],
    propulsion: "Unknown",
    summary: "",
    specs: [
      {
        key: "range",
        label: "Range",
        claims: [{ value: 100, source: "x", date: day(reportedDaysAgo) }],
        discoveredBy: "ai",
      },
    ],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...over,
  }) as unknown as Drone;

/** A drone whose stored brief matches its facts as they are now. */
const withBrief = (d: Drone, generatedAt: string): Drone => ({
  ...d,
  llmSummary: "Old overview.",
  llmBrief: {
    overview: "Old overview.",
    verified: ["a"],
    caveats: [],
    provenance: [],
    nextChecks: [],
  },
  llmSummaryGeneratedAt: generatedAt,
  llmSummaryFingerprint: buildSystemEvidenceDigest(d).fingerprint,
});

const GOOD = JSON.stringify({
  overview: "A loitering munition.",
  verified: ["x reports a 100 km range"],
  caveats: [],
  provenance: ["x"],
  nextChecks: ["Find a second source for the range"],
});

async function setup(drones: Drone[], opts: { sql?: boolean; conflict?: Set<string> } = {}) {
  const store = new LocalStorageStore();
  await store.seed("drones", drones);
  const puts: Drone[] = [];
  const documents = {
    load: (c: "drones") => store.load(c),
    put: async (c: "drones", doc: Drone, rev: number | null) => {
      if (opts.conflict?.has(doc.id)) throw new DocumentConflictError(c, doc.id);
      puts.push(doc);
      return await store.put(c, doc, rev);
    },
  } as unknown as ServerDocumentStore;
  setServerServices({
    backend: {
      kind: "postgres",
      capabilities: { revisions: true, sql: opts.sql ?? true },
      serverStorage: true,
      documents: async () => documents,
      archiveCounts: async () => null,
    } satisfies StorageBackend,
    verification: {
      ...nullVerificationRepo,
      usedToday: async () => model.used,
      recordUsage: async (purpose: string, u: { input: number; output: number }) => {
        model.recorded.push({ purpose, ...u });
      },
    },
  });
  return { puts, stored: async () => ((await store.load("drones")) ?? []).map((r) => r.doc) };
}

beforeEach(() => {
  model.reply = GOOD;
  model.calls = 0;
  model.prompts = [];
  model.outage = false;
  model.used = { input: 0, output: 0 };
  model.recorded = [];
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("what makes a brief stale", () => {
  it("is the fingerprint the page computes, whatever the age", () => {
    const d = drone("a");
    const fresh = withBrief(d, day(300));
    expect(briefStatus(fresh).fingerprint).toBe(buildSystemEvidenceDigest(fresh).fingerprint);
    expect(briefStatus(fresh).state).toBe("unchanged");
    expect(briefStatus(fresh).needsWork).toBe(false);
    const edited = { ...fresh, origin: "RU" };
    expect(briefStatus(edited).state).toBe("changed");
    expect(briefStatus(d).state).toBe("missing");
  });

  it("treats a blob stored by the earlier parser as changed", () => {
    const d = withBrief(drone("a"), day(1));
    const blob = { ...d, llmBrief: { ...d.llmBrief!, overview: '```json\n{"overview":' } };
    expect(briefStatus({ ...blob, llmBrief: { ...blob.llmBrief, verified: [] } }).state).toBe(
      "changed",
    );
  });
});

describe("reading a reply", () => {
  it("returns null for a reply that is not the object or has no overview", () => {
    expect(parseBriefReply("not json at all")).toBeNull();
    expect(parseBriefReply(JSON.stringify({ overview: "  ", verified: ["x"] }))).toBeNull();
    expect(parseBriefReply(GOOD)?.overview).toBe("A loitering munition.");
  });

  it("keeps the page's prose fallback", () => {
    expect(readBriefReply("just prose").overview).toBe("just prose");
  });
});

describe("open next checks", () => {
  it("returns the brief's checks with the entry id, deduplicated", () => {
    const d = withBrief(drone("a"), day(1));
    const e = {
      ...d,
      llmBrief: { ...d.llmBrief!, nextChecks: ["Check A", " check a ", "", "Check B"] },
    };
    expect(openNextChecks(e)).toEqual({ droneId: "a", checks: ["Check A", "Check B"] });
    expect(openNextChecks(drone("b"))).toEqual({ droneId: "b", checks: [] });
  });
});

describe("the order entries are taken in", () => {
  it("puts recently reported entries first, newest report first, then the oldest brief", () => {
    const entries = [
      withBrief(drone("old-brief", {}, 60), day(100)),
      drone("recent-2", {}, 5),
      withBrief(drone("older-brief", {}, 60), day(10)),
      drone("recent-1", {}, 1),
    ];
    expect(briefQueue(entries, NOW.getTime()).map((d) => d.id)).toEqual([
      "recent-1",
      "recent-2",
      "old-brief",
      "older-brief",
    ]);
  });
});

describe("the job", () => {
  it("writes a missing brief to the stored entry and records its tokens under its own purpose", async () => {
    const s = await setup([drone("a")]);
    const r = await runBriefRefresh({ now: NOW });
    expect(r.written).toEqual(["a"]);
    const [a] = await s.stored();
    expect(a!.llmBrief?.overview).toBe("A loitering munition.");
    expect(a!.llmSummaryFingerprint).toBe(buildSystemEvidenceDigest(drone("a")).fingerprint);
    expect(a!.llmSummaryGeneratedAt).toBe(NOW.toISOString());
    expect(model.recorded).toEqual([{ purpose: "dossier_brief", input: 100, output: 50 }]);
  });

  it("does not rewrite an entry whose fingerprint is unchanged, however old the brief is", async () => {
    await setup([withBrief(drone("a"), "2020-01-01T00:00:00Z")]);
    const r = await runBriefRefresh({ now: NOW });
    expect(model.calls).toBe(0);
    expect(r.due).toBe(0);
    expect(r.written).toEqual([]);
  });

  it("rewrites an entry whose fingerprint changed", async () => {
    const d = withBrief(drone("a"), day(1));
    const s = await setup([{ ...d, origin: "RU" }]);
    const r = await runBriefRefresh({ now: NOW });
    expect(r.written).toEqual(["a"]);
    expect((await s.stored())[0]!.llmBrief?.overview).toBe("A loitering munition.");
  });

  it("takes recently reported entries first and stops at the cap", async () => {
    await setup([drone("stale", {}, 90), drone("fresh", {}, 1), drone("mid", {}, 3)]);
    const r = await runBriefRefresh({ now: NOW, max: 2 });
    expect(r.written).toEqual(["fresh", "mid"]);
    expect(r.reason).toMatch(/per-run cap/);
  });

  it("skips a merged donor and writes the keeper's stored document, never the group view", async () => {
    const keeper = drone("keeper", {}, 1);
    const donor = drone("donor", { mergedInto: "keeper", mergedAt: day(1) }, 1);
    const s = await setup([keeper, donor]);
    const r = await runBriefRefresh({ now: NOW });
    expect(r.written).toEqual(["keeper"]);
    expect(s.puts.map((p) => p.id)).toEqual(["keeper"]);
    expect("viewOf" in s.puts[0]!).toBe(false);
    const stored = await s.stored();
    expect(stored.find((d) => d.id === "donor")!.llmBrief).toBeUndefined();
    // The donor's own claims reach the keeper's brief through the group view, as on the page.
    expect(model.prompts).toHaveLength(1);
  });

  it("drops the brief on a write conflict and keeps the old one", async () => {
    const d = withBrief(drone("a"), day(1));
    const s = await setup([{ ...d, origin: "RU" }], { conflict: new Set(["a"]) });
    const r = await runBriefRefresh({ now: NOW });
    expect(r.written).toEqual([]);
    expect(r.dropped).toBe(1);
    expect((await s.stored())[0]!.llmBrief?.overview).toBe("Old overview.");
  });

  it("stores nothing for an unparsable or empty reply, and the previous brief stays", async () => {
    const d = withBrief(drone("a"), day(1));
    const s = await setup([{ ...d, origin: "RU" }]);
    for (const reply of ["I cannot do that", JSON.stringify({ overview: "", verified: ["x"] })]) {
      model.reply = reply;
      const r = await runBriefRefresh({ now: NOW });
      expect(r.written).toEqual([]);
      expect(r.dropped).toBe(1);
    }
    expect(s.puts).toEqual([]);
    expect((await s.stored())[0]!.llmBrief?.overview).toBe("Old overview.");
  });

  it("stops at its own daily ceiling", async () => {
    await setup([drone("a"), drone("b")]);
    model.used = { input: 1_000_000, output: 0 };
    const r = await runBriefRefresh({ now: NOW });
    expect(model.calls).toBe(0);
    expect(r.reason).toBe("daily token ceiling reached");

    vi.stubEnv("BRIEF_DAILY_INPUT_TOKENS", "10_000_000");
    const r2 = await runBriefRefresh({ now: NOW });
    expect(r2.written).toHaveLength(2);
  });

  it("ends quietly on a provider outage", async () => {
    const s = await setup([drone("a"), drone("b")]);
    model.outage = true;
    const r = await runBriefRefresh({ now: NOW });
    expect(model.calls).toBe(1);
    expect(r.reason).toBe("provider outage");
    expect(s.puts).toEqual([]);
  });

  it("with the switch off makes no call and no write", async () => {
    vi.stubEnv("BRIEF_REFRESH", "off");
    const s = await setup([drone("a")]);
    const r = await runBriefRefresh({ now: NOW });
    expect(r).toMatchObject({ ran: false, reason: "switched off" });
    expect(model.calls).toBe(0);
    expect(s.puts).toEqual([]);
  });

  it("does nothing without a database", async () => {
    await setup([drone("a")], { sql: false });
    const r = await runBriefRefresh({ now: NOW });
    expect(r.ran).toBe(false);
    expect(model.calls).toBe(0);
  });
});

describe("the scheduled task", () => {
  it("names a defined switch and its Nitro task file exists", () => {
    const t = SCHEDULED_TASKS.find((x) => x.name === "dossier:briefs")!;
    expect(t.cron).toBe("10 * * * *");
    expect(t.switch).toBe("brief_refresh");
    expect(AUTONOMY_SWITCH_NAMES).toContain("brief_refresh");
    expect(existsSync("tasks/dossier/briefs.ts")).toBe(true);
  });
});
