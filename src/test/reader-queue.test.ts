import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  chatCompletionOnce: vi.fn(),
  /** When each provider's pause ends. */
  pausedUntil: new Map<string, number>(),
}));

vi.mock("@/shared/infra/postgres/db.server", () => ({
  dbConfigured: () => false,
  db: () => {
    throw new Error("the database driver must not be touched");
  },
}));
vi.mock("@/shared/infra/autonomy/ledger.server", () => ({
  recordAutonomyEvent: vi.fn(async () => {}),
  recordVerificationRunEvent: vi.fn(async () => {}),
}));
vi.mock("@/shared/infra/ai-proxy.server", () => ({
  chatCompletionOnce: hoisted.chatCompletionOnce,
  visionReaders: () => [],
}));
vi.mock("@/shared/infra/ai-provider-state.server", () => ({
  cooling: (provider: string) => {
    const ms = (hoisted.pausedUntil.get(provider) ?? 0) - Date.now();
    return ms > 0 ? { ms, reason: "timeout" } : undefined;
  },
}));
vi.mock("@/shared/infra/ai-providers", () => ({
  getAvailableProviders: () => [{ name: "nvidia" }, { name: "deeprelay" }],
  getProviderModel: (p: { name: string }) => `${p.name}-model`,
}));

import { CLAIMS_PER_QUESTION, questionsOf } from "@/entities/drone/entailment";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import { nullVerificationRepo } from "@/shared/infra/null-repos/verification";
import { setServerServices } from "@/shared/infra/server-services.server";
import { entailmentOutcome } from "@/shared/infra/task-runs.server";
import { resetReaderRun, runEntailment } from "@/shared/infra/verification/entailment.server";

const HOUR = 3_600_000;
const TIMEOUT = { ok: false, error: "Provider timeout", outage: false, unanswered: true };
const REFUSED = { ok: false, error: "Provider rate limit (429)", outage: true };

/** A post by its id, with how many claims it carries and which model extracted them. */
interface Post {
  id: string;
  claims?: number;
  extractor?: string | string[];
  /** The checks verified its claims. */
  verified?: boolean;
}
let posts: Post[] = [];
let stored: Drone;

const store = (list: Post[]) => {
  posts = list;
  stored = {
    id: "lancet-3",
    name: "Lancet-3",
    aliases: [],
    specs: [
      {
        key: "range",
        label: "Range",
        unit: "km",
        discoveredBy: "ai",
        claims: list.flatMap((p) =>
          Array.from({ length: p.claims ?? 1 }, (_, i) => ({
            id: `${p.id}-${i + 1}`,
            value: 40 + i,
            raw: `${40 + i} km`,
            source: "Reuters",
            sourceId: p.id,
            date: "2026-12-20",
            evidence: "a range",
            model:
              [p.extractor ?? "deeprelay-model"].flat()[i] ??
              [p.extractor ?? "deeprelay-model"].flat()[0],
            verification: { state: p.verified ? "verified" : "uncertain", checks: [] },
          })),
        ) as unknown as SpecClaim[],
      },
    ],
  } as unknown as Drone;
};

/** The post and the number of claims of each question a provider was asked. */
const asked = (provider?: string) =>
  hoisted.chatCompletionOnce.mock.calls
    .map(([d]) => d as { provider: string; prompt: string })
    .filter((d) => !provider || d.provider === provider)
    .map(
      (d) => `${/post (\w+)/.exec(d.prompt)![1]}:${d.prompt.match(/^\[\d+\] system/gm)!.length}`,
    );
const read = () => stored.specs[0]!.claims.filter((c) => c.entailment).map((c) => c.id);

const reply = (d: { prompt: string }) => ({
  ok: true,
  content: JSON.stringify({
    answers: d.prompt
      .match(/^\[\d+\] system/gm)!
      .map((_, i) => ({ ref: String(i + 1), verdict: "not_found" })),
  }),
  usage: { input: 100, output: 10 },
});
const answers = (by: (d: { provider: string; prompt: string }) => object | undefined) =>
  hoisted.chatCompletionOnce.mockImplementation(
    async (d: { provider: string; prompt: string }) => by(d) ?? reply(d),
  );

/** One run, with any pause in it passed at once. */
const run = async () => {
  const done = runEntailment();
  await vi.runAllTimersAsync();
  return await done;
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-25T10:55:00Z") });
  vi.stubEnv("AI_VERIFIER", "on");
  vi.stubEnv("VERIFIER_PROVIDERS", "nvidia,deeprelay");
  resetReaderRun();
  hoisted.pausedUntil.clear();
  let rev = 0;
  const backend: StorageBackend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () =>
      ({
        load: async (c: string) => (c === "drones" ? [{ doc: stored, rev }] : null),
        seed: async () => {},
        put: async (_c: string, doc: Drone) => {
          stored = doc;
          return ++rev;
        },
        remove: async () => {},
      }) as unknown as ServerDocumentStore,
    archiveCounts: async () => null,
  };
  setServerServices({
    backend,
    verification: {
      ...nullVerificationRepo,
      recordUsage: async () => {},
      // The first post in the list is the newest.
      postTexts: async (wanted) =>
        posts
          .filter((p) => wanted.includes(p.id))
          .map((p) => ({
            id: p.id,
            text: `The Lancet-3 has a range, post ${p.id} says.`,
            created_at: new Date(Date.UTC(2026, 11, 20) - posts.indexOf(p) * HOUR),
          })),
    },
    audit: {
      auditedClaimIdsExceptControls: async () => [],
      fingerprintedItems: async () => [],
      appendReaderRows: async () => {},
    } as never,
  });
});
afterEach(() => {
  vi.useRealTimers();
  setServerServices(null);
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("the claims the checks verified", () => {
  const VERIFIED = { verified: true, extractor: "other-model" };

  it("are read after the others, also after one that waited for a paused reader", async () => {
    store([
      { id: "v", ...VERIFIED },
      { id: "a", extractor: "deeprelay-model" },
      { id: "b", extractor: "nvidia-model" },
    ]);
    hoisted.pausedUntil.set("nvidia", Date.now() + 120_000);
    answers(() => undefined);
    expect(await run()).toMatchObject({ posts: 2, verifiedPosts: 1, claims: 3 });
    expect(asked()).toEqual(["b:1", "a:1", "v:1"]);
  });

  it("are read after a claim that got no answer the hour before", async () => {
    store([{ id: "v", ...VERIFIED }, { id: "a" }]);
    answers((d) => (d.prompt.includes("post a ") ? TIMEOUT : REFUSED));
    await run();
    hoisted.chatCompletionOnce.mockClear();
    await vi.advanceTimersByTimeAsync(HOUR);
    answers(() => undefined);
    await run();
    expect(asked()).toEqual(["a:1", "v:1"]);
  });

  it("leave the second half of the day's output to the others", async () => {
    // A call sets aside 2,500 tokens: within the whole of 4,000, not within half of it.
    vi.stubEnv("VERIFIER_DAILY_OUTPUT_TOKENS", "4000");
    store([{ id: "a" }, { id: "v", ...VERIFIED }]);
    answers(() => undefined);
    const result = await run();
    expect(asked()).toEqual(["a:1"]);
    expect(result.reason).toContain("1 verified claim(s) wait to be read");
  });

  it("raise no alert when no reader is free for them", async () => {
    store([{ id: "a" }, ...["v", "w", "x"].map((id) => ({ id, ...VERIFIED }))]);
    answers((d) => (d.prompt.includes("post a ") ? undefined : REFUSED));
    const result = await run();
    expect(result).toMatchObject({ posts: 1, verifiedPosts: 0, noReader: 0, unanswered: 0 });
    expect(entailmentOutcome(result).status).toBe("ok");
  });

  it("are read in doubt first among themselves, and never before what waits for a reader", async () => {
    const read = async () => {
      store([
        { id: "v", ...VERIFIED },
        { id: "w", ...VERIFIED },
        { id: "x", ...VERIFIED },
        { id: "a" },
        { id: "b" },
      ]);
      const [range] = stored.specs;
      // The oldest one's figure is one that its own two sources disagree on.
      const [v, w, x, a, b] = range!.claims as [
        SpecClaim,
        SpecClaim,
        SpecClaim,
        SpecClaim,
        SpecClaim,
      ];
      const other = {
        ...x,
        id: "x-2",
        value: 900,
        raw: "900 km",
        source: "Janes",
        sourceId: "gone",
      };
      stored.specs = [
        { ...range!, claims: [v, w, a, b] },
        { ...range!, key: "range_max", semantic: "range.max", claims: [x, other] },
      ];
      answers(() => undefined);
      await run();
      const order = asked();
      hoisted.chatCompletionOnce.mockClear();
      return order;
    };
    vi.stubEnv("RADAR_STEERING", "off");
    expect(await read()).toEqual(["a:1", "b:1", "v:1", "w:1", "x:1"]);
    vi.stubEnv("RADAR_STEERING", "on");
    expect(await read()).toEqual(["a:1", "b:1", "x:1", "v:1", "w:1"]);
  });

  it("are not read where they could not be held, or with the switch off", async () => {
    store([{ id: "v", ...VERIFIED }]);
    delete stored.specs[0]!.claims[0]!.model;
    answers(() => undefined);
    await run();
    store([{ id: "v", ...VERIFIED }]);
    vi.stubEnv("READER_HOLD", "off");
    await run();
    expect(asked()).toEqual([]);
  });
});

describe("what one question carries", () => {
  it("at most three claims, in order, and a claim that must be alone by itself", () => {
    expect(CLAIMS_PER_QUESTION).toBe(3);
    expect(questionsOf([1, 2, 3, 4, 5, 6, 7], (n) => n === 2)).toEqual([[1, 3, 4], [5, 6, 7], [2]]);
    expect(questionsOf([], () => false)).toEqual([]);
  });

  it("a post with more claims is asked in several, and every claim gets its own answer", async () => {
    store([{ id: "a", claims: 7 }]);
    answers(() => undefined);
    expect(await run()).toMatchObject({ posts: 1, claims: 7, notFound: 7, deferred: 0 });
    expect(asked()).toEqual(["a:3", "a:3", "a:1"]);
    expect(read()).toHaveLength(7);
  });

  it("a post half answered keeps what was answered and stays due", async () => {
    store([{ id: "a", claims: 4 }]);
    answers((d) => (d.prompt.includes('"43 km"') ? TIMEOUT : undefined));
    expect(await run()).toMatchObject({ posts: 1, claims: 3, unanswered: 0, deferred: 1 });
    expect(read()).toEqual(["a-1", "a-2", "a-3"]);
  });
});

describe("a post no reader is free for", () => {
  it("takes no place in the run, so one behind the cap is read by the reader that may", async () => {
    hoisted.pausedUntil.set("nvidia", Date.now() + HOUR);
    store([
      ...Array.from({ length: 45 }, (_, i) => ({ id: `g${i}` })),
      { id: "last", extractor: "other" },
    ]);
    answers(() => undefined);
    const r = await run();
    expect(asked()).toEqual(["last:1"]);
    expect(r).toMatchObject({ posts: 1, noReader: 45, deferred: 45 });
    expect(r.reason).toContain("45 found no reader free or willing");
  });

  it("is read in the same run once the reader's pause ends", async () => {
    store([{ id: "a" }, { id: "b" }]);
    hoisted.pausedUntil.set("nvidia", Date.now() + 5 * 60_000);
    answers(() => undefined);
    expect(await run()).toMatchObject({ posts: 2, noReader: 0, deferred: 0 });
    expect(asked("nvidia")).toEqual(["a:1", "b:1"]);
  });

  it("ends a run whose reader keeps refusing, after ten minutes of waiting at most", async () => {
    store([{ id: "a" }, { id: "b" }]);
    const from = Date.now();
    answers(() => {
      hoisted.pausedUntil.set("nvidia", Date.now() + 60_000);
      return REFUSED;
    });
    expect(await run()).toMatchObject({ posts: 0, noReader: 2, unanswered: 0 });
    expect(Date.now() - from).toBeLessThanOrEqual(10 * 60_000);
    expect(asked().length).toBeLessThanOrEqual(11);
    // Nobody read it, so nothing says the question is at fault: it is due at once.
    answers(() => undefined);
    vi.setSystemTime(Date.now() + HOUR);
    expect(await run()).toMatchObject({ posts: 2 });
  });

  it("a refusal that parks no provider takes no place either, and is not repeated per post", async () => {
    store([
      ...Array.from({ length: 45 }, (_, i) => ({ id: `g${i}` })),
      { id: "last", extractor: "other" },
    ]);
    answers((d) => (d.provider === "nvidia" ? { ...REFUSED, error: "budget" } : undefined));
    expect(await run()).toMatchObject({ posts: 1, noReader: 45 });
    expect(asked("deeprelay")).toEqual(["last:1"]);
    expect(asked("nvidia").length).toBeLessThanOrEqual(11);
  });

  it("does not hold back the others when only its own size was refused", async () => {
    store([{ id: "big" }, { id: "b" }]);
    answers((d) => (d.prompt.includes("post big") ? { ...REFUSED, oversized: true } : undefined));
    expect(await run()).toMatchObject({ posts: 1, noReader: 1 });
    expect(asked()).toEqual(["big:1", "b:1"]);
  });

  it("is sent once a run to a reader that rejects the question itself", async () => {
    store([{ id: "bad" }, { id: "b" }]);
    answers((d) =>
      d.prompt.includes("post bad")
        ? { ok: false, error: "Provider bad request (400)", outage: false }
        : undefined,
    );
    expect(await run()).toMatchObject({ posts: 1, noReader: 1, unanswered: 0 });
    expect(asked()).toEqual(["bad:1", "b:1"]);
  });

  it("stores what was read before it waits for a reader", async () => {
    hoisted.pausedUntil.set("nvidia", Date.now() + 5 * 60_000);
    store([{ id: "a" }, { id: "b", extractor: "other" }]);
    answers(() => undefined);
    const done = runEntailment();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read()).toEqual(["b-1"]);
    await vi.runAllTimersAsync();
    expect(await done).toMatchObject({ posts: 2 });
  });

  it("is not a fault when the day's share is what ran out", async () => {
    store([{ id: "a" }, { id: "b" }]);
    answers(() => ({ ...REFUSED, loopSpent: true }));
    const r = await run();
    expect(r).toMatchObject({ posts: 0, noReader: 0, unanswered: 0, deferred: 2 });
    expect(entailmentOutcome(r).status).toBe("skipped");
  });

  it("the cap still counts every question a reader was asked", async () => {
    store(Array.from({ length: 45 }, (_, i) => ({ id: `p${i}` })));
    answers(() => TIMEOUT);
    const r = await run();
    expect(asked()).toHaveLength(40);
    expect(r.reason).toContain("asked 40 questions, the per-run cap");
  });
});

describe("a question a reader took and did not answer", () => {
  it("waits a day while the rest go on, and its claims are then asked one by one", async () => {
    store([{ id: "slow", claims: 2 }, { id: "b" }]);
    answers((d) => (d.prompt.includes("post slow") ? TIMEOUT : undefined));
    expect(await run()).toMatchObject({ posts: 1, unanswered: 1, deferred: 1 });
    expect(asked()).toEqual(["slow:2", "b:1"]);

    hoisted.chatCompletionOnce.mockClear();
    vi.setSystemTime(Date.now() + HOUR);
    const waits = await run();
    expect(asked()).toEqual([]);
    expect(waits.reason).toContain("1 rest a day");
    expect(waits.deferred).toBe(1);
    expect(entailmentOutcome(waits).status).toBe("ok");

    vi.setSystemTime(Date.now() + 24 * HOUR);
    answers(() => undefined);
    expect(await run()).toMatchObject({ posts: 1, claims: 2, unanswered: 0 });
    expect(asked()).toEqual(["slow:1", "slow:1"]);
  });

  it("goes to the next reader that may read it, and then does not wait", async () => {
    store([{ id: "a", extractor: "other" }]);
    answers((d) => (d.provider === "nvidia" ? TIMEOUT : undefined));
    expect(await run()).toMatchObject({ posts: 1, unanswered: 0 });
    expect(asked("deeprelay")).toEqual(["a:1"]);
  });

  it("does not wait a day when another reader that may read it was only paused", async () => {
    hoisted.pausedUntil.set("deeprelay", Date.now() + 60_000);
    store([{ id: "a", extractor: "other" }]);
    answers((d) => (d.provider === "nvidia" ? TIMEOUT : undefined));
    expect(await run()).toMatchObject({ posts: 1, unanswered: 0 });
    expect(asked("nvidia")).toEqual(["a:1"]);
    expect(asked("deeprelay")).toEqual(["a:1"]);
  });

  it.each([
    ["times out on everything", TIMEOUT],
    ["sends only unusable replies", { ...TIMEOUT, error: "Invalid provider response" }],
  ])("a reader that %s puts no post to rest, and every run is an alert", async (_, failure) => {
    store([{ id: "a" }, { id: "b" }]);
    answers(() => failure);
    for (let hour = 0; hour < 3; hour++) {
      const r = await run();
      expect(r).toMatchObject({ posts: 0, unanswered: 2 });
      expect(entailmentOutcome(r).status).toBe("alert");
      vi.setSystemTime(Date.now() + HOUR);
    }
    answers(() => undefined);
    expect(await run()).toMatchObject({ posts: 2 });
  });

  it("is asked after the others in the next run", async () => {
    store([{ id: "a" }]);
    answers(() => TIMEOUT);
    await run();
    hoisted.chatCompletionOnce.mockClear();
    store([{ id: "a" }, { id: "b" }]);
    answers(() => undefined);
    await run();
    expect(asked()).toEqual(["b:1", "a:1"]);
  });

  it("is not sent to the same provider again at once", async () => {
    store([{ id: "a" }]);
    answers(() => TIMEOUT);
    await run();
    expect(hoisted.chatCompletionOnce).toHaveBeenCalledTimes(1);
    expect(hoisted.chatCompletionOnce.mock.calls[0]![0]).toMatchObject({ moveOn: true });
  });
});

describe("who is asked", () => {
  it("never a model that extracted one of the claims in the question", async () => {
    store([{ id: "a", claims: 2, extractor: ["nvidia-model", "other"] }]);
    answers(() => undefined);
    await run();
    expect(asked("nvidia")).toEqual([]);
    expect(asked("deeprelay")).toEqual(["a:2"]);
  });

  it("each about its own claim, when no reader may read them together", async () => {
    store([{ id: "a", claims: 2, extractor: ["nvidia-model", "deeprelay-model"] }]);
    answers(() => undefined);
    expect(await run()).toMatchObject({ claims: 2, deferred: 0 });
    expect(asked("nvidia")).toEqual(["a:1"]);
    expect(asked("deeprelay")).toEqual(["a:1"]);
  });

  it("nobody, when every reader extracted the claim, and that is no alert", async () => {
    store([{ id: "a" }]);
    for (const c of stored.specs[0]!.claims) c.models = ["nvidia-model", "deeprelay-model"];
    const r = await run();
    expect(asked()).toEqual([]);
    expect(r).toMatchObject({ posts: 0, noReader: 0, deferred: 1 });
    expect(entailmentOutcome(r).status).toBe("ok");
  });

  it("once, when a second run is started while one is under way", async () => {
    store([{ id: "a" }]);
    answers(() => undefined);
    const both = Promise.all([runEntailment(), runEntailment()]);
    await vi.runAllTimersAsync();
    const [one, two] = await both;
    expect(two).toBe(one);
    expect(asked()).toEqual(["a:1"]);
  });
});

describe("how the run is reported", () => {
  const ran = {
    ran: true,
    reason: "tried every post that was due",
    posts: 0,
    claims: 0,
    supported: 0,
    unsupported: 0,
    contradicted: 0,
    notFound: 0,
    uncertain: 0,
    deferred: 0,
    unanswered: 0,
    noReader: 0,
    tokens: { input: 0, output: 0 },
  };
  it.each([
    ["nothing due", {}, "ok"],
    ["work and nothing read", { noReader: 1 }, "alert"],
    ["mostly without an answer", { posts: 2, noReader: 30, unanswered: 2 }, "alert"],
    ["mostly read", { posts: 30, noReader: 2, unanswered: 2 }, "ok"],
    ["switched off", { ran: false }, "skipped"],
  ])("%s", (_, over, status) => {
    expect(entailmentOutcome({ ...ran, ...over }).status).toBe(status);
  });
});
