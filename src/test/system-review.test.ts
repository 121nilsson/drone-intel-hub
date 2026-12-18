// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkedProposals,
  excerptsFor,
  nextReviewTarget,
  readReviewReply,
} from "@/entities/drone/system-review";
import type { AliasClaim, Drone } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullVerificationRepo } from "@/shared/infra/null-repos/verification";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";

const model = vi.hoisted(() => ({
  reply: "{}",
  calls: 0,
  used: { input: 0, output: 0 },
  readers: [{ provider: "test", model: "reader-model" }],
  failing: new Set<string>(),
  asked: [] as string[],
}));
vi.mock("@/shared/infra/verification/entailment.server", () => ({
  CEILING: { input: 1_000_000, output: 100_000 },
  CHARS_PER_TOKEN: 3,
  OUTPUT_RESERVE: 2500,
  readerOptions: () => model.readers,
  ask: async (reader: { provider: string }) => {
    model.calls++;
    model.asked.push(reader.provider);
    if (model.failing.has(reader.provider))
      return { ok: false, outage: false, error: "The operation was aborted due to timeout" };
    return { ok: true, content: model.reply, usage: { input: 100, output: 20 } };
  },
  usedToday: async () => model.used,
  recordUsage: async () => {},
}));
const { runSystemReview } = await import("@/shared/infra/identity/system-review.server");

const spec = {
  key: "range",
  label: "Range",
  claims: [{ value: 1, source: "x" }],
  discoveredBy: "ai",
};
const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone =>
  ({
    id,
    name,
    aliases: [],
    domain: "Air",
    origin: "IR",
    operators: [],
    propulsion: "Unknown",
    summary: "",
    specs: [spec],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...over,
  }) as unknown as Drone;

const shahed = drone("shahed-136", "Shahed-136");
const NOW = new Date("2026-12-06T12:00:00Z");
const post = (id: string, outlet: string, text: string): VerificationPostRow => ({
  id,
  sourceName: outlet,
  url: `https://example.test/${id}`,
  text,
  contentHash: null,
});
const posts = [
  post(
    "p1",
    "Militarnyi",
    "Geran-2 (Shahed-136) struck Kyiv overnight. Air defence shot down most.",
  ),
  post("p2", "TWZ", "Iran's Shahed-136, also known as Geran-2, was used again."),
];

describe("system review checks", () => {
  const reviewPosts = posts.map((p) => ({ id: p.id, outlet: p.sourceName ?? "", text: p.text! }));

  it("keeps a proposal only when its quote is in the cited post and names alias and system", () => {
    const reply = readReviewReply({
      aliases: [
        { alias: "Geran-2", quote: "Geran-2 (Shahed-136) struck Kyiv overnight.", postId: "p1" },
        { alias: "Sparrow-9", quote: "Sparrow-9 (Shahed-136) struck Kyiv.", postId: "p1" },
        { alias: "Geran-2", quote: "Geran-2 and Lancet-3 were seen.", postId: "p2" },
        { alias: "Geran-2", quote: "Geran-2 (Shahed-136) struck Kyiv overnight.", postId: "nope" },
      ],
      relations: [
        {
          kind: "variant_of",
          other: "Shahed-131",
          quote: "Shahed-136 is a larger Shahed-131",
          postId: "p1",
        },
      ],
    });
    const out = checkedProposals(reply, reviewPosts, shahed, [shahed]);
    expect(out.aliases.map((a) => a.alias)).toEqual(["Geran-2"]);
    expect(out.relations).toEqual([]);
  });

  it("survives a reply that is not the shape asked for", () => {
    for (const junk of [null, "text", [], { aliases: "x", relations: 3 }, { aliases: [null, 5] }])
      expect(readReviewReply(junk)).toEqual({ aliases: [], relations: [] });
  });

  it("reads the sentences that name the system, once per repeated text", () => {
    const e = excerptsFor(
      [
        ...posts.map((p) => ({ id: p.id, outlet: p.sourceName!, text: p.text! })),
        { id: "p3", outlet: "Copy", text: posts[0]!.text! },
      ],
      ["Shahed-136"],
    );
    expect(e.map((x) => x.post.id)).toEqual(["p1", "p2"]);
  });

  it("reads a never-read system first, then waits for it to gain claims", () => {
    const read = drone("a", "A", {
      identityReview: { at: NOW.toISOString(), claims: 1, posts: 3, aliases: 0, relations: [] },
    });
    const fresh = drone("b", "B");
    expect(nextReviewTarget([read, fresh], NOW.getTime())?.id).toBe("b");
    expect(nextReviewTarget([read], NOW.getTime())).toBeUndefined();
    const grown = {
      ...read,
      specs: [{ ...spec, claims: [spec.claims[0], spec.claims[0]] }],
    } as Drone;
    expect(nextReviewTarget([grown], NOW.getTime())?.id).toBe("a");
    expect(nextReviewTarget([read], NOW.getTime() + 15 * 86_400_000)?.id).toBe("a");
  });
});

async function setup(rows: VerificationPostRow[]) {
  const store = new LocalStorageStore();
  await store.seed("drones", [shahed, drone("lancet-3", "Lancet-3", { specs: [] })]);
  await store.seed("candidates", []);
  await store.seed("dispatches", []);
  const events: LedgerRecord[] = [];
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () => store as unknown as ServerDocumentStore,
    archiveCounts: async () => null,
  } satisfies StorageBackend;
  setServerServices({
    backend,
    verification: { ...nullVerificationRepo, postsMentioning: async () => rows },
    ledger: { ...nullLedgerRepo, append: async (e) => (events.push(e), null) },
  });
  return {
    events,
    stored: async () =>
      ((await store.load("drones")) ?? []).find((d) => d.doc.id === "shahed-136")!.doc,
  };
}

describe("runSystemReview", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    model.calls = 0;
    model.used = { input: 0, output: 0 };
    model.readers = [{ provider: "test", model: "reader-model" }];
    model.failing = new Set();
    model.asked = [];
  });
  afterEach(() => setServerServices(null));

  it("asks the next reader when one fails, and says why when none answers", async () => {
    model.readers = [
      { provider: "slow", model: "m1" },
      { provider: "fast", model: "m2" },
    ];
    model.failing = new Set(["slow"]);
    model.reply = JSON.stringify({
      aliases: [
        { alias: "Geran-2", quote: "Geran-2 (Shahed-136) struck Kyiv overnight.", postId: "p1" },
      ],
      relations: [],
    });
    await setup(posts);
    expect(await runSystemReview({ now: NOW })).toMatchObject({ ran: true, aliases: 1 });
    expect(model.asked).toEqual(["slow", "fast"]);

    model.failing = new Set(["slow", "fast"]);
    model.asked = [];
    await setup(posts);
    const r = await runSystemReview({ now: NOW });
    expect(r.ran).toBe(false);
    expect(r.reason).toContain("no reader answered: The operation was aborted");
  });

  it("turns a quoted alias into a candidate and drops an invented one", async () => {
    model.reply = JSON.stringify({
      aliases: [
        { alias: "Geran-2", quote: "Geran-2 (Shahed-136) struck Kyiv overnight.", postId: "p1" },
        {
          alias: "Sparrow-9",
          quote: "Sparrow-9 (Shahed-136) struck Kyiv overnight.",
          postId: "p1",
        },
      ],
      relations: [],
    });
    const env = await setup(posts);
    const r = await runSystemReview({ now: NOW });
    expect(r).toMatchObject({ ran: true, droneId: "shahed-136", aliases: 1 });
    const saved = await env.stored();
    const claims: AliasClaim[] = saved.aliasClaims ?? [];
    expect(claims.map((c) => [c.alias, c.status])).toEqual([["Geran-2", "candidate"]]);
    expect(claims[0]?.evidence).toContain("Geran-2 (Shahed-136)");
    expect(saved.identityReview).toMatchObject({ posts: 2, aliases: 1 });
    expect(env.events.map((e) => e.action)).toEqual(["system_reviewed"]);
  });

  it("does nothing when the switch is off, and stops at the token ceiling", async () => {
    const env = await setup(posts);
    vi.stubEnv("IDENTITY_REVIEW", "off");
    expect(await runSystemReview({ now: NOW })).toMatchObject({
      ran: false,
      reason: "switched off",
    });
    vi.unstubAllEnvs();
    model.used = { input: 1_000_000, output: 0 };
    expect(await runSystemReview({ now: NOW })).toMatchObject({ ran: false });
    expect(model.calls).toBe(0);
    expect((await env.stored()).identityReview).toBeUndefined();
  });

  it("marks a system with no report as read, so it is not picked again at once", async () => {
    const env = await setup([]);
    const r = await runSystemReview({ now: NOW });
    expect(r.ran).toBe(true);
    expect(model.calls).toBe(0);
    expect((await env.stored()).identityReview).toMatchObject({ posts: 0 });
  });
});
