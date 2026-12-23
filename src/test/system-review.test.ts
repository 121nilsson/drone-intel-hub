// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkedProposals,
  excerptsFor,
  nextReviewTarget,
  readReviewReply,
} from "@/entities/drone/system-review";
import { catalogueView } from "@/entities/drone/identity-group";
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
  stop: undefined as string | undefined,
  readers: [{ provider: "test", model: "reader-model" }],
  failing: new Set<string>(),
  refusing: new Set<string>(),
  rejecting: new Set<string>(),
  asked: [] as string[],
}));
vi.mock("@/shared/infra/verification/entailment.server", () => ({
  CHARS_PER_TOKEN: 3,
  readerOptions: () => model.readers,
  ask: async (reader: { provider: string }) => {
    model.calls++;
    model.asked.push(reader.provider);
    if (model.refusing.has(reader.provider))
      return { ok: false, outage: true, error: "Provider rate limit (429)" };
    if (model.failing.has(reader.provider))
      return {
        ok: false,
        outage: false,
        unanswered: true,
        error: "The operation was aborted due to timeout",
      };
    if (model.rejecting.has(reader.provider))
      return { ok: false, outage: false, error: "Provider model not found (404)" };
    return { ok: true, content: model.reply, usage: { input: 100, output: 20 } };
  },
  recordUsage: async () => {},
}));
vi.mock("@/shared/infra/loop-budget.server", () => ({ outputStop: async () => model.stop }));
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
    model.readers = [{ provider: "test", model: "reader-model" }];
    model.failing = new Set();
    model.refusing = new Set();
    model.rejecting = new Set();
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

  it("lets a system no reader answered about wait a day, then clears the mark", async () => {
    model.readers = [
      { provider: "slow", model: "m1" },
      { provider: "full", model: "m2" },
    ];
    model.failing = new Set(["slow"]);
    // The last reader's refusal must not hide that the first one took the question and failed.
    model.refusing = new Set(["full"]);
    model.reply = "{}";
    const env = await setup(posts);
    const later = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);
    expect(await runSystemReview({ now: NOW })).toMatchObject({
      ran: false,
      droneId: "shahed-136",
    });
    expect((await env.stored()).identityReviewFailedAt).toBe(NOW.toISOString());
    expect((await env.stored()).identityReview).toBeUndefined();

    model.asked = [];
    expect((await runSystemReview({ now: later(23) })).reason).toBe("nothing due");
    expect(model.asked).toEqual([]);

    model.failing = new Set();
    expect(await runSystemReview({ now: later(25) })).toMatchObject({ ran: true });
    expect((await env.stored()).identityReviewFailedAt).toBeUndefined();
    expect((await env.stored()).identityReview).toBeDefined();
  });

  it.each([
    ["refused", "provider outage"],
    ["rejected", "no reader took it"],
  ])("does not hold a system back when the call was only %s", async (how, said) => {
    if (how === "refused") model.refusing = new Set(["test"]);
    else model.rejecting = new Set(["test"]);
    const env = await setup(posts);
    expect((await runSystemReview({ now: NOW })).reason).toContain(said);
    expect((await env.stored()).identityReviewFailedAt).toBeUndefined();
  });

  it("passes over a mark from before the last review", () => {
    const review = { at: NOW.toISOString(), claims: 0, posts: 1, aliases: 0, relations: [] };
    const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
    const entry = (failed: string) =>
      drone("a", "A", { identityReview: review, identityReviewFailedAt: failed });
    expect(nextReviewTarget([entry(at(-1000))], NOW.getTime() + 5000)?.id).toBe("a");
    expect(nextReviewTarget([entry(at(1000))], NOW.getTime() + 5000)).toBeUndefined();
  });

  it("keeps the mark of an entry that is then merged into another", () => {
    const other = drone("geran-2", "Geran-2", {
      mergedInto: "shahed-136",
      identityReviewFailedAt: NOW.toISOString(),
    });
    const view = catalogueView([shahed, other]).find((d) => d.id === "shahed-136")!;
    expect(view.identityReviewFailedAt).toBe(NOW.toISOString());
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
    model.stop = "daily token ceiling reached";
    expect(await runSystemReview({ now: NOW })).toMatchObject({ ran: false, reason: model.stop });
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
