// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone } from "@/entities/drone/types";
import { simHash64 } from "@/entities/dispatch/simhash";
import { NO_SIGNAL_STORED } from "@/entities/source/cadence";
import { PROBATION_MS } from "@/entities/source/discovery";
import { probeDue } from "@/entities/source/health";
import type { MonitoredSource } from "@/entities/source/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import { AUTONOMY_SWITCH_NAMES } from "@/shared/infra/autonomy/switches.server";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { setServerServices } from "@/shared/infra/server-services.server";
import { setHostCheck } from "@/shared/infra/sources/safe-fetch.server";
import { runSourceDiscovery } from "@/shared/infra/sources/source-discovery.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { discoveryOutcome } from "@/shared/infra/task-runs.server";

const NOW = new Date("2026-12-11T12:00:00Z");
const DAY = 86_400_000;

const feedSource = (id: string, name: string, over: Partial<MonitoredSource> = {}) =>
  ({
    id,
    name,
    platform: "RSS",
    handle: `https://${id}.example.net/feed`,
    domain: "Multi",
    notes: "",
    autoSync: true,
    ...over,
  }) satisfies MonitoredSource;

const ALPHA = feedSource("alpha", "Alpha Wire");
const BETA = feedSource("beta", "Beta Post");

let n = 0;
const post = (source: MonitoredSource, text: string, over: Partial<RawDispatch> = {}) => {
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
    ...over,
  } satisfies RawDispatch;
};

/** Three relevant posts from two monitored outlets that cite `cite`. */
const citing = (cite: string, createdAt?: string) => [
  post(ALPHA, `Interceptor drone footage, source ${cite}`, createdAt ? { createdAt } : {}),
  post(ALPHA, `Another interceptor drone clip from ${cite}`, createdAt ? { createdAt } : {}),
  post(BETA, `Shahed drone shot down, video via ${cite}`, createdAt ? { createdAt } : {}),
];

/** A stored post of a source, relevant or not, for the yield record. */
const stored = (source: MonitoredSource, relevant: boolean) =>
  post(source, "Weather and sports roundup", {
    status: relevant ? "processed" : "irrelevant",
  });

/** A real-shaped t.me/s preview page. */
const tgPage = (chan: string, texts: string[]) =>
  `<html><body>${texts
    .map(
      (t, i) =>
        `<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message text_not_supported_wrap js-widget_message" data-post="${chan}/${100 + i}">` +
        `<div class="tgme_widget_message_text js-message_text" dir="auto">${t}</div>` +
        `<div class="tgme_widget_message_footer"><a class="tgme_widget_message_date" href="https://t.me/${chan}/${100 + i}"><time datetime="2026-12-0${(i % 9) + 1}T10:00:00+00:00" class="time">10:00</time></a></div></div></div>`,
    )
    .join("\n")}</body></html>`;

const DRONE_TEXTS = [
  "FPV interceptor drone shot down a Shahed near the northern border today.",
  "New batch of quadcopter drones delivered to the brigade this week.",
  "Jammer teams report heavy electronic warfare activity along the front.",
  "Local weather forecast for the coming week, rain expected in the south.",
  "Sports results from the weekend league are available in the channel.",
  "Reminder about the donation fund for the unit, thanks to everyone.",
];
const NOISE_TEXTS = DRONE_TEXTS.slice(3).concat([
  "Recipe of the day: borscht with beans.",
  "Lost cat found in the park, call the number.",
]);

const rssFeed = (host: string, titles: string[]) =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>${host}</title>${titles
    .map(
      (t, i) =>
        `<item><title>${t}</title><description>${t} Full story continues with more detail for readers of this outlet.</description><link>https://${host}/a/${i}</link><guid>https://${host}/a/${i}</guid><pubDate>Mon, 0${(i % 9) + 1} Dec 2026 10:00:00 GMT</pubDate></item>`,
    )
    .join("")}</channel></rss>`;

type Route = (url: string) => { status?: number; body: string } | undefined;

function stubFetch(routes: Route) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      const url = String(input);
      calls.push(url);
      const r = routes(url);
      return new Response(r?.body ?? "not found", { status: r ? (r.status ?? 200) : 404 });
    }),
  );
  return calls;
}

/** A ledger that remembers what the loop wrote, stamps events with a clock the test moves, and links withdrawals. */
function fakeLedger(clock: { now: string }, seeded: AutonomyEvent[] = []) {
  const events: AutonomyEvent[] = [...seeded];
  const repo = {
    ...nullLedgerRepo,
    async append(r: LedgerRecord) {
      const id = `e${events.length + 1}`;
      events.unshift({
        id,
        at: clock.now,
        action: r.action,
        actor: r.actor,
        actorKind: r.actorKind,
        targetCollection: r.targetCollection,
        targetId: r.targetId,
        verdict: r.verdict ?? undefined,
        before: r.before,
        after: r.after,
        reason: r.reason ?? undefined,
        reversible: r.reversible,
      } as AutonomyEvent);
      return id;
    },
    async byActions(actions: readonly string[], limit: number) {
      return events.filter((e) => actions.includes(e.action)).slice(0, limit);
    },
    async markReversed(w: string, a: string, collection: string, id: string) {
      const withdrawal = events.find(
        (e) => e.action === w && e.targetCollection === collection && e.targetId === id,
      );
      const applied = events.find(
        (e) =>
          e.action === a && e.targetCollection === collection && e.targetId === id && !e.reversedBy,
      );
      if (withdrawal && applied) applied.reversedBy = withdrawal.id;
    },
  };
  return { events, repo };
}

/** The system the test channels name; a candidate that names none is turned down. */
const SHAHED = {
  id: "shahed",
  name: "Shahed",
  aliases: [],
  domain: "Air",
  origin: "Iran",
  operators: [],
  status: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  payloads: [],
  updatedAt: NOW.toISOString(),
} as unknown as Drone;

async function setup(
  sources: MonitoredSource[],
  dispatches: RawDispatch[],
  ledgerSeed: AutonomyEvent[] = [],
) {
  const store = new LocalStorageStore();
  await store.seed("drones", [SHAHED]);
  await store.seed("candidates", []);
  await store.seed("sources", sources);
  await store.seed("dispatches", dispatches);
  const clock = { now: NOW.toISOString() };
  const ledger = fakeLedger(clock, ledgerSeed);
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () => store as unknown as ServerDocumentStore,
    archiveCounts: async () => null,
  } satisfies StorageBackend;
  setServerServices({ backend, ledger: ledger.repo });
  return {
    clock,
    events: ledger.events,
    sources: async () => ((await store.load("sources")) ?? []).map((d) => d.doc),
    source: async (id: string) =>
      ((await store.load("sources")) ?? []).find((d) => d.doc.id === id)?.doc,
  };
}

beforeEach(() => {
  vi.unstubAllEnvs();
  // The mocked hosts do not resolve; the address check is exercised in safe-fetch.test.ts.
  setHostCheck(async () => true);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setServerServices(null);
  setHostCheck(null);
});

const run = (over: Parameters<typeof runSourceDiscovery>[0] = {}) =>
  runSourceDiscovery({ now: NOW, ...over });

const tgRoute =
  (chan: string, texts: string[]): Route =>
  (url) =>
    url === `https://t.me/s/${chan}` ? { body: tgPage(chan, texts) } : undefined;

describe("adopting a Telegram channel", () => {
  it("adds a cited channel after a real preview fetch parses its posts, with marker and ledger event", async () => {
    const calls = stubFetch(tgRoute("dronewatchua", DRONE_TEXTS));
    const h = await setup([ALPHA, BETA], citing("t.me/dronewatchua"));
    const report = await run();
    expect(report.added).toEqual(["discovered-tg-dronewatchua"]);
    expect(calls).toEqual(["https://t.me/s/dronewatchua"]);
    const added = await h.source("discovered-tg-dronewatchua");
    expect(added).toMatchObject({
      platform: "Telegram",
      handle: "@dronewatchua",
      autoSync: true,
      discovered: {
        citations: 3,
        citedBy: ["Alpha Wire", "Beta Post"],
        probationUntil: new Date(NOW.getTime() + PROBATION_MS).toISOString(),
      },
    });
    expect(added!.discovered!.sample).toHaveLength(3);
    expect(h.events).toHaveLength(1);
    expect(h.events[0]).toMatchObject({
      action: "source_discovered",
      targetCollection: "sources",
      targetId: "discovered-tg-dronewatchua",
      reversible: true,
    });
  });

  it("refuses a channel with fewer than five parsed posts", async () => {
    stubFetch(tgRoute("dronewatchua", DRONE_TEXTS.slice(0, 4)));
    const h = await setup([ALPHA, BETA], citing("t.me/dronewatchua"));
    const report = await run();
    expect(report.added).toEqual([]);
    expect(report.declined).toEqual(["tg:dronewatchua"]);
    expect((await h.sources()).map((s) => s.id)).toEqual(["alpha", "beta"]);
    expect(h.events[0]).toMatchObject({
      action: "source_discovery_withdrawn",
      verdict: "declined",
      after: { key: "tg:dronewatchua", reason: "only 4 parsed posts, 5 needed" },
    });
  });

  it("refuses a channel with enough posts and none on topic", async () => {
    stubFetch(tgRoute("dronewatchua", NOISE_TEXTS.concat(NOISE_TEXTS).slice(0, 6)));
    const h = await setup([ALPHA, BETA], citing("t.me/dronewatchua"));
    const report = await run();
    expect(report.added).toEqual([]);
    expect(h.events[0]!.after).toMatchObject({ reason: "0 of 6 parsed posts on topic, 2 needed" });
  });

  it("does not try a turned-down candidate again for 30 days, then tries again", async () => {
    const calls = stubFetch(tgRoute("dronewatchua", DRONE_TEXTS.slice(0, 2)));
    const later = new Date(NOW.getTime() + 28 * DAY).toISOString();
    const h = await setup(
      [ALPHA, BETA],
      [...citing("t.me/dronewatchua"), ...citing("t.me/dronewatchua", later)],
    );
    await run();
    expect(calls).toHaveLength(1);
    await run({ now: new Date(NOW.getTime() + 29 * DAY) });
    expect(calls).toHaveLength(1);
    await run({ now: new Date(NOW.getTime() + 31 * DAY) });
    expect(calls).toHaveLength(2);
    expect(h.events.filter((e) => e.verdict === "declined")).toHaveLength(2);
  });

  it("refuses a channel that does not answer", async () => {
    stubFetch(() => undefined);
    const h = await setup([ALPHA, BETA], citing("t.me/dronewatchua"));
    expect((await run()).added).toEqual([]);
    expect(h.events[0]!.after).toMatchObject({ declined: true, reason: "Telegram 404" });
  });
});

describe("adopting a web outlet", () => {
  const cite = "https://www.droneanalysis.example.org/report";

  it("finds the advertised feed, tests it through the RSS collector and adds the feed", async () => {
    const titles = DRONE_TEXTS.slice(0, 3).concat(NOISE_TEXTS.slice(0, 3));
    const calls = stubFetch((url) =>
      url === "https://droneanalysis.example.org/"
        ? {
            body: `<html><head><link rel="alternate" type="application/rss+xml" href="/atom/main.xml"></head></html>`,
          }
        : url === "https://droneanalysis.example.org/atom/main.xml"
          ? { body: rssFeed("droneanalysis.example.org", titles) }
          : undefined,
    );
    const h = await setup([ALPHA, BETA], citing(cite));
    const report = await run();
    expect(report.added).toEqual(["discovered-droneanalysis-example-org"]);
    expect(calls).toEqual([
      "https://droneanalysis.example.org/",
      "https://droneanalysis.example.org/atom/main.xml",
    ]);
    expect(await h.source("discovered-droneanalysis-example-org")).toMatchObject({
      platform: "RSS",
      handle: "https://droneanalysis.example.org/atom/main.xml",
      autoSync: true,
    });
  });

  it("falls back to /feed, and never follows a feed link to another site", async () => {
    const titles = DRONE_TEXTS.slice(0, 3).concat(NOISE_TEXTS.slice(0, 3));
    const calls = stubFetch((url) =>
      url === "https://droneanalysis.example.org/"
        ? {
            body: `<link rel="alternate" type="application/rss+xml" href="https://169.254.169.254/latest/meta-data">`,
          }
        : url === "https://droneanalysis.example.org/feed"
          ? { body: rssFeed("droneanalysis.example.org", titles) }
          : undefined,
    );
    await setup([ALPHA, BETA], citing(cite));
    const report = await run();
    expect(report.added).toHaveLength(1);
    expect(calls.some((u) => u.includes("169.254"))).toBe(false);
  });

  it("refuses a site whose feed has too few posts", async () => {
    stubFetch((url) =>
      url === "https://droneanalysis.example.org/feed"
        ? { body: rssFeed("droneanalysis.example.org", DRONE_TEXTS.slice(0, 3)) }
        : undefined,
    );
    const h = await setup([ALPHA, BETA], citing(cite));
    const report = await run();
    expect(report.added).toEqual([]);
    expect(h.events[0]!.after).toMatchObject({ key: "droneanalysis.example.org", declined: true });
  });
});

describe("the cap", () => {
  const three = () => [
    ...citing("t.me/chanone"),
    ...citing("t.me/chantwo"),
    ...citing("t.me/chanthree"),
  ];
  const everyChannel: Route = (url) => {
    const chan = url.match(/t\.me\/s\/(\w+)/)?.[1];
    return chan ? { body: tgPage(chan, DRONE_TEXTS) } : undefined;
  };

  it("adds one source a run from a fresh ledger", async () => {
    stubFetch(everyChannel);
    await setup([ALPHA, BETA], three());
    expect((await run()).added).toHaveLength(1);
  });

  it("adds the candidate that names the most systems, and leaves the other for the next run", async () => {
    const texts: Record<string, string[]> = {
      chanone: DRONE_TEXTS,
      chantwo: DRONE_TEXTS.map((t) => `${t} Shahed.`),
    };
    stubFetch((url) => {
      const chan = url.match(/t\.me\/s\/(\w+)/)?.[1];
      return chan && texts[chan] ? { body: tgPage(chan, texts[chan]) } : undefined;
    });
    const h = await setup(
      [ALPHA, BETA],
      [...citing("t.me/chanone"), ...citing("t.me/chanone"), ...citing("t.me/chantwo")],
    );
    const report = await run();
    expect(report.added).toEqual(["discovered-tg-chantwo"]);
    expect(report.declined).toEqual([]);
    expect(h.events).toHaveLength(1);
    expect(report.reason).toContain("(2 candidates, 2 tested, 1 passed and wait)");
    h.clock.now = new Date(NOW.getTime() + DAY).toISOString();
    expect((await run({ now: new Date(NOW.getTime() + DAY) })).added).toEqual([
      "discovered-tg-chanone",
    ]);
  });

  it("tests and adds only one of two names of the same site", async () => {
    const calls = stubFetch((url) =>
      /example\.org\/feed$/.test(url)
        ? { body: rssFeed("maker.example.org", DRONE_TEXTS) }
        : undefined,
    );
    await setup(
      [ALPHA, BETA],
      [...citing("https://maker.example.org/a"), ...citing("https://en.maker.example.org/a")],
    );
    expect((await run({ maxAdd: 2 })).added).toHaveLength(1);
    expect(new Set(calls.map((u) => new URL(u).host)).size).toBe(1);
  });

  it("adds at most two, once earlier additions have survived", async () => {
    stubFetch(everyChannel);
    const survivors = Array.from(
      { length: 10 },
      (_, i) =>
        ({
          id: `old${i}`,
          at: new Date(NOW.getTime() - 5 * DAY).toISOString(),
          action: "source_discovered",
          actor: "sources:discover",
          actorKind: "system",
          targetCollection: "sources",
          targetId: `discovered-old${i}`,
          reversible: true,
        }) satisfies AutonomyEvent,
    );
    const h = await setup([ALPHA, BETA], three(), survivors);
    const report = await run();
    expect(report.added).toHaveLength(2);
    expect(
      h.events.filter((e) => e.action === "source_discovered" && e.id.startsWith("e")),
    ).toHaveLength(2);
  });

  it("adds nothing while most of its recent additions were reversed, but still judges probation", async () => {
    stubFetch(everyChannel);
    const reversed = Array.from(
      { length: 6 },
      (_, i) =>
        ({
          id: `old${i}`,
          at: new Date(NOW.getTime() - 2 * DAY).toISOString(),
          action: "source_discovered",
          actor: "sources:discover",
          actorKind: "system",
          targetCollection: "sources",
          targetId: `discovered-old${i}`,
          reversible: true,
          reversedBy: `w${i}`,
        }) satisfies AutonomyEvent,
    );
    await setup([ALPHA, BETA], three(), reversed);
    expect((await run()).added).toEqual([]);
  });
});

describe("probation and withdrawal", () => {
  const marker = (over = {}) => ({
    at: new Date(NOW.getTime() - 2 * DAY).toISOString(),
    citations: 3,
    citedBy: ["Alpha Wire", "Beta Post"],
    sample: [],
    probationUntil: new Date(NOW.getTime() + 19 * DAY).toISOString(),
    ...over,
  });
  const found = (over: Partial<MonitoredSource> = {}) =>
    feedSource("found", "Found Feed", { discovered: marker(), ...over });
  const noise = (s: MonitoredSource, count: number) =>
    Array.from({ length: count }, () => stored(s, false));

  it("turns off a discovered source with no relevant post in a no-signal record, and writes the event", async () => {
    stubFetch(() => undefined);
    const s = found();
    const h = await setup([ALPHA, BETA, s], noise(s, NO_SIGNAL_STORED));
    // The addition's own event, so the withdrawal can be linked to it.
    h.events.unshift({
      id: "added",
      at: new Date(NOW.getTime() - 2 * DAY).toISOString(),
      action: "source_discovered",
      actor: "sources:discover",
      actorKind: "system",
      targetCollection: "sources",
      targetId: "found",
      reversible: true,
    });
    const report = await run();
    expect(report.withdrawn).toEqual(["found"]);
    const after = (await h.source("found"))!;
    expect(after.autoSync).toBe(false);
    expect(after.disabledReason).toBeUndefined();
    expect(after.discovered).toMatchObject({
      withdrawnAt: NOW.toISOString(),
      withdrawnReason: `${NO_SIGNAL_STORED} posts stored, none relevant`,
    });
    const withdrawal = h.events.find((e) => e.action === "source_discovery_withdrawn")!;
    expect(withdrawal).toMatchObject({ verdict: "withdrawn", targetId: "found", reversible: true });
    expect(h.events.find((e) => e.id === "added")!.reversedBy).toBe(withdrawal.id);
  });

  it("the weekly probe does not revive it, and later runs neither re-add nor re-judge it", async () => {
    const calls = stubFetch(tgRoute("dronewatchua", DRONE_TEXTS));
    const s = feedSource("found", "Found Feed", {
      platform: "Telegram",
      handle: "@dronewatchua",
      discovered: marker(),
    });
    const h = await setup(
      [ALPHA, BETA, s],
      [...noise(s, NO_SIGNAL_STORED), ...citing("t.me/dronewatchua")],
    );
    await run();
    const withdrawn = (await h.source("found"))!;
    expect(withdrawn.autoSync).toBe(false);
    expect(probeDue(withdrawn, NOW.getTime() + 30 * DAY)).toBe(false);
    const again = await run({ now: new Date(NOW.getTime() + 2 * DAY) });
    expect(again.added).toEqual([]);
    expect(again.withdrawn).toEqual([]);
    expect(calls).toEqual([]);
    expect((await h.sources()).filter((x) => x.handle === "@dronewatchua")).toHaveLength(1);
  });

  it("turns off a source whose probation ends with zero relevant posts", async () => {
    const s = found({
      discovered: marker({ probationUntil: new Date(NOW.getTime() - DAY).toISOString() }),
    });
    const h = await setup([ALPHA, BETA, s], noise(s, 3));
    expect((await run()).withdrawn).toEqual(["found"]);
    expect((await h.source("found"))!.discovered!.withdrawnReason).toContain("probation ended");
  });

  it("keeps a source that yields, and stamps it confirmed when probation ends", async () => {
    const s = found({
      discovered: marker({ probationUntil: new Date(NOW.getTime() - DAY).toISOString() }),
    });
    const h = await setup([ALPHA, BETA, s], [...noise(s, 30), stored(s, true)]);
    const report = await run();
    expect(report.confirmed).toEqual(["found"]);
    expect(report.withdrawn).toEqual([]);
    const after = (await h.source("found"))!;
    expect(after.autoSync).toBe(true);
    expect(after.discovered!.confirmedAt).toBe(NOW.toISOString());
    expect(h.events).toEqual([]);
  });

  it("never touches a source without the marker, however noisy", async () => {
    const plain = feedSource("plain", "Plain Feed");
    const h = await setup([ALPHA, BETA, plain], noise(plain, 60));
    const report = await run();
    expect(report.withdrawn).toEqual([]);
    expect(await h.source("plain")).toEqual(plain);
  });
});

describe("the analyst outranks the loop", () => {
  const chan: Route = tgRoute("dronewatchua", DRONE_TEXTS);

  it("never re-adds a discovered source an analyst switched off", async () => {
    const calls = stubFetch(chan);
    const off = feedSource("discovered-tg-dronewatchua", "@dronewatchua", {
      platform: "Telegram",
      handle: "@dronewatchua",
      autoSync: false,
      discovered: {
        at: "2026-12-01T00:00:00Z",
        citations: 3,
        citedBy: ["Alpha Wire", "Beta Post"],
        sample: [],
        probationUntil: new Date(NOW.getTime() + 10 * DAY).toISOString(),
      },
    });
    const h = await setup([ALPHA, BETA, off], citing("t.me/dronewatchua"));
    const report = await run();
    expect(report).toMatchObject({ added: [], withdrawn: [], confirmed: [] });
    expect(calls).toEqual([]);
    expect(await h.source(off.id)).toEqual(off);
  });

  it("never re-adds one an analyst removed: its addition event is the trace", async () => {
    const calls = stubFetch(chan);
    const added = {
      id: "e0",
      at: new Date(NOW.getTime() - 9 * DAY).toISOString(),
      action: "source_discovered",
      actor: "sources:discover",
      actorKind: "system",
      targetCollection: "sources",
      targetId: "discovered-tg-dronewatchua",
      after: { key: "tg:dronewatchua", handle: "@dronewatchua" },
      reversible: true,
    } satisfies AutonomyEvent;
    const h = await setup([ALPHA, BETA], citing("t.me/dronewatchua"), [added]);
    const report = await run();
    expect(report.added).toEqual([]);
    expect(calls).toEqual([]);
    expect((await h.sources()).map((s) => s.id)).toEqual(["alpha", "beta"]);
  });

  it("does not bring a removed site back under another of its names", async () => {
    const calls = stubFetch(() => undefined);
    const added = {
      id: "e0",
      at: new Date(NOW.getTime() - 9 * DAY).toISOString(),
      action: "source_discovered",
      actor: "sources:discover",
      actorKind: "system",
      targetCollection: "sources",
      targetId: "discovered-maker-example-org",
      after: { key: "maker.example.org" },
      reversible: true,
    } satisfies AutonomyEvent;
    await setup([ALPHA, BETA], citing("https://en.maker.example.org/a"), [added]);
    await run();
    expect(calls).toEqual([]);
  });

  it("does not stop at the removal of one source: other candidates are still found", async () => {
    stubFetch((url) =>
      url.includes("t.me/s/chantwo") ? { body: tgPage("chantwo", DRONE_TEXTS) } : undefined,
    );
    const removed = {
      id: "e0",
      at: new Date(NOW.getTime() - 9 * DAY).toISOString(),
      action: "source_discovered",
      actor: "sources:discover",
      actorKind: "system",
      targetCollection: "sources",
      targetId: "discovered-tg-chanone",
      after: { key: "tg:chanone" },
      reversible: true,
    } satisfies AutonomyEvent;
    await setup([ALPHA, BETA], [...citing("t.me/chanone"), ...citing("t.me/chantwo")], [removed]);
    expect((await run()).added).toEqual(["discovered-tg-chantwo"]);
  });
});

describe("the switch and the registry", () => {
  it("with the switch off nothing is read, fetched, changed or recorded", async () => {
    vi.stubEnv("SOURCE_DISCOVERY", "off");
    const calls = stubFetch(tgRoute("dronewatchua", DRONE_TEXTS));
    const s = feedSource("found", "Found Feed", {
      discovered: {
        at: "2026-12-01T00:00:00Z",
        citations: 3,
        citedBy: [],
        sample: [],
        probationUntil: new Date(NOW.getTime() - DAY).toISOString(),
      },
    });
    const h = await setup([ALPHA, BETA, s], citing("t.me/dronewatchua"));
    const report = await run();
    expect(report).toMatchObject({ ran: false, reason: "switched off", added: [] });
    expect(calls).toEqual([]);
    expect(h.events).toEqual([]);
    expect(await h.source("found")).toEqual(s);
    expect((await h.sources()).map((x) => x.id)).toEqual(["alpha", "beta", "found"]);
  });

  it("is a scheduled task naming a defined switch, at 01:20 daily", () => {
    const task = SCHEDULED_TASKS.find((t) => t.name === "sources:discover")!;
    expect(task).toMatchObject({ cron: "20 1 * * *", label: "Source discovery" });
    expect(AUTONOMY_SWITCH_NAMES).toContain(task.switch);
    expect(task.switch).toBe("source_discovery");
  });

  it("reports its outcome for the task log", () => {
    expect(
      discoveryOutcome({ ran: true, reason: "ok", added: ["a"], withdrawn: [] }).summary,
    ).toContain("1 source(s) added");
    expect(
      discoveryOutcome({ ran: false, reason: "switched off", added: [], withdrawn: [] }),
    ).toEqual({ status: "skipped", summary: "switched off" });
  });
});
