// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { simHash64 } from "@/entities/dispatch/simhash";
import type { MonitoredSource } from "@/entities/source/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { setServerServices } from "@/shared/infra/server-services.server";
import { readDiscoveryView } from "@/shared/infra/sources/source-discovery.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";

const NOW = new Date("2026-12-11T12:00:00Z");
const DAY = 86_400_000;

const src = (id: string, name: string, over: Partial<MonitoredSource> = {}): MonitoredSource => ({
  id,
  name,
  platform: "RSS",
  handle: `https://${id}.example.net/feed`,
  domain: "Multi",
  notes: "",
  autoSync: true,
  ...over,
});
const ALPHA = src("alpha", "Alpha Wire");
const BETA = src("beta", "Beta Post");

let n = 0;
const post = (source: MonitoredSource, text: string): RawDispatch => {
  n++;
  return {
    id: `${source.id}|p${n}`,
    sourceId: source.id,
    sourceName: source.name,
    externalId: `p${n}`,
    url: `https://${source.id}.example.net/story-${n}`,
    text,
    createdAt: new Date(NOW.getTime() - 3 * DAY - n * 1000).toISOString(),
    status: "processed",
    contentHash: simHash64(
      Array.from({ length: 40 }, (_, i) => `w${(n * 7919 + i * 104729) % 1000003}`).join(" "),
    ),
  };
};
/** Three posts from two outlets: meets the bar. */
const cite = (what: string): RawDispatch[] => [
  post(ALPHA, `Drone footage via ${what}`),
  post(ALPHA, `More drone footage via ${what}`),
  post(BETA, `Interceptor drone clip, source ${what}`),
];

const event = (over: Partial<AutonomyEvent>): AutonomyEvent =>
  ({
    id: `e${Math.random()}`,
    at: NOW.toISOString(),
    actor: "sources:discover",
    actorKind: "system",
    targetCollection: "sources",
    reversible: false,
    ...over,
  }) as AutonomyEvent;

async function setup(
  sources: MonitoredSource[],
  dispatches: RawDispatch[],
  events: AutonomyEvent[],
) {
  const store = new LocalStorageStore();
  await store.seed("sources", sources);
  await store.seed("dispatches", dispatches);
  const append = vi.fn();
  const ledger = {
    ...nullLedgerRepo,
    append,
    async byActions(actions: readonly string[]) {
      return events.filter((e) => actions.includes(e.action));
    },
  };
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () => store as unknown as ServerDocumentStore,
    archiveCounts: async () => null,
  } satisfies StorageBackend;
  setServerServices({ backend, ledger });
  return { store, append };
}

afterEach(() => {
  vi.unstubAllGlobals();
  setServerServices(null);
});

describe("discovery candidates view", () => {
  it("states each candidate in words and never fetches or writes", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const probation = src("discovered-tg-onprobation", "@onprobation", {
      platform: "Telegram",
      handle: "@onprobation",
      discovered: {
        at: NOW.toISOString(),
        citations: 3,
        citedBy: ["Alpha Wire", "Beta Post"],
        sample: [],
        probationUntil: new Date(NOW.getTime() + 10 * DAY).toISOString(),
      },
    });
    const confirmed = src("discovered-tg-confirmed", "@confirmed", {
      platform: "Telegram",
      handle: "@confirmed",
      discovered: {
        at: NOW.toISOString(),
        citations: 3,
        citedBy: ["Alpha Wire"],
        sample: [],
        probationUntil: NOW.toISOString(),
        confirmedAt: "2026-12-01T00:00:00.000Z",
      },
    });
    const withdrawn = src("discovered-tg-withdrawn", "@withdrawn", {
      platform: "Telegram",
      handle: "@withdrawn",
      autoSync: false,
      discovered: {
        at: NOW.toISOString(),
        citations: 3,
        citedBy: ["Alpha Wire"],
        sample: [],
        probationUntil: NOW.toISOString(),
        withdrawnAt: "2026-12-05T00:00:00.000Z",
        withdrawnReason: "7 posts stored, none relevant",
      },
    });
    const posts = [
      ...cite("t.me/waitingchan"),
      post(ALPHA, "Drone news t.me/almostchan"),
      post(BETA, "Drone news t.me/almostchan"),
      post(ALPHA, "Drone news t.me/lonelychan"),
      ...cite("https://youtube.com/watch?v=1"),
      ...cite("t.me/declinedchan"),
      ...cite("t.me/removedchan"),
    ];
    const events = [
      event({
        action: "source_discovery_withdrawn",
        verdict: "declined",
        targetId: "candidate:tg:declinedchan",
        at: new Date(NOW.getTime() - 2 * DAY).toISOString(),
        after: { key: "tg:declinedchan", declined: true, reason: "only 2 parsed posts, 5 needed" },
      }),
      event({
        action: "source_discovered",
        targetId: "discovered-tg-removedchan",
        after: { key: "tg:removedchan" },
      }),
    ];
    const { store, append } = await setup(
      [ALPHA, BETA, probation, confirmed, withdrawn],
      posts,
      events,
    );
    const before = JSON.stringify([await store.load("sources"), await store.load("dispatches")]);

    const view = await readDiscoveryView(NOW);
    const state = (key: string) => view.rows.find((r) => r.key === key);

    expect(state("tg:onprobation")).toMatchObject({ state: "on_probation" });
    expect(state("tg:onprobation")!.detail).toContain("on probation until 2026-12-21");
    expect(state("tg:confirmed")).toMatchObject({ state: "confirmed" });
    expect(state("tg:withdrawn")!.detail).toContain("none relevant");
    expect(state("tg:withdrawn")).toMatchObject({ state: "withdrawn" });
    expect(state("tg:waitingchan")).toMatchObject({
      state: "meets_bar",
      citations: 3,
      outlets: 2,
      headline: true,
    });
    expect(state("tg:almostchan")).toMatchObject({ state: "below_bar", headline: false });
    expect(state("tg:almostchan")!.detail).toBe("below the bar: 2 of 3 citations");
    expect(state("tg:lonelychan")).toMatchObject({ state: "below_bar", headline: false });
    expect(state("tg:lonelychan")!.detail).toBe("below the bar: 1 of 3 citations, 1 of 2 outlets");
    expect(state("tg:declinedchan")).toMatchObject({ state: "declined", headline: false });
    expect(state("tg:declinedchan")!.detail).toContain("only 2 parsed posts");
    expect(state("tg:declinedchan")!.detail).toContain("tried again from 2027-01-08");
    expect(state("tg:removedchan")).toMatchObject({ state: "removed", headline: false });
    expect(state("youtube.com")).toMatchObject({ state: "blocked", citations: 3, outlets: 2 });
    expect(view.enabled).toBe(true);
    expect(view.bar).toEqual({ citations: 3, outlets: 2 });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
    expect(JSON.stringify([await store.load("sources"), await store.load("dispatches")])).toBe(
      before,
    );
  });

  it("lets a declined candidate back in once the decline is older than the retry window", async () => {
    const old = event({
      action: "source_discovery_withdrawn",
      verdict: "declined",
      targetId: "candidate:tg:oldchan",
      at: new Date(NOW.getTime() - 40 * DAY).toISOString(),
      after: { key: "tg:oldchan", declined: true, reason: "no feed" },
    });
    await setup([ALPHA, BETA], cite("t.me/oldchan"), [old]);
    const view = await readDiscoveryView(NOW);
    expect(view.rows.find((r) => r.key === "tg:oldchan")?.state).toBe("meets_bar");
  });

  it("does not list a source that was already followed", async () => {
    const followed = src("gamma", "Gamma", { platform: "Telegram", handle: "@followedchan" });
    await setup([ALPHA, BETA, followed], cite("t.me/followedchan"), []);
    const view = await readDiscoveryView(NOW);
    expect(view.rows.find((r) => r.key === "tg:followedchan")).toBeUndefined();
  });
});
