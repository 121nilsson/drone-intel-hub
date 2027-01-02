// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { MonitoredSource } from "@/entities/source/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import type { WebSearch, WebSearchResult } from "@/shared/contracts/web-search";
import { AUTONOMY_SWITCH_NAMES } from "@/shared/infra/autonomy/switches.server";
import { nullEchoRepo } from "@/shared/infra/null-repos/echo";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullRecallRepo } from "@/shared/infra/null-repos/recall";
import { nullWebSearch } from "@/shared/infra/null-repos/webSearch";
import { setServerServices } from "@/shared/infra/server-services.server";
import {
  NO_PROVIDER_REASON,
  checkFetchUrl,
  isPrivateAddress,
  outletFor,
  runGapCollection,
  safeGet,
} from "@/shared/infra/sources/gap-collection.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { gapsOutcome } from "@/shared/infra/task-runs.server";

const NOW = new Date("2026-12-11T12:00:00Z");
const DAY = 86_400_000;

const ALPHA: MonitoredSource = {
  id: "alpha",
  name: "Alpha Wire",
  platform: "RSS",
  handle: "https://wire.example.net/feed",
  domain: "Multi",
  notes: "",
  autoSync: true,
};

const NEVER_SEEN = [
  {
    name: "Zephyr Strike",
    class: "loitering munition",
    outcome: "never_seen",
    qid: "Q1",
    labels: {},
    origin: "UA",
  },
];

const ARTICLE = (name: string) =>
  `The ${name} drone was shown to the press this week, and its makers described the airframe and the warhead in some detail for the visiting reporters.`;

/** What the injected article reader returns: the page body is already the text. */
const extract = async (html: string) => (html.length > 20 ? { text: html } : null);

function fakeLedger(seeded: AutonomyEvent[] = []) {
  const events: AutonomyEvent[] = [...seeded];
  const repo = {
    ...nullLedgerRepo,
    async append(r: LedgerRecord) {
      const id = `e${events.length + 1}`;
      events.unshift({
        id,
        at: NOW.toISOString(),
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
  };
  return { events, repo };
}

const priorEvent = (id: string, daysAgo: number, key: string): AutonomyEvent =>
  ({
    id,
    at: new Date(NOW.getTime() - daysAgo * DAY).toISOString(),
    action: "gap_searched",
    actor: "sources:gaps",
    actorKind: "system",
    targetCollection: "dispatches",
    targetId: key,
    reversible: false,
    after: { kind: "never_seen", key, name: "x", query: "x", stored: ["d"] },
  }) as AutonomyEvent;

type Route = (url: string) => Response | undefined;

function stubFetch(routes: Route) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      const url = String(input);
      calls.push(url);
      return routes(url) ?? new Response("not found", { status: 404 });
    }),
  );
  return calls;
}

const html = (body: string) =>
  new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });

function provider(results: WebSearchResult[]) {
  const search = vi.fn(async (_q: string, _o: { limit: number }) => results);
  const p: WebSearch = { provider: "brave", search };
  return { p, search };
}

const hit = (url: string): WebSearchResult => ({ url, title: "t", snippet: "s" });

/** Every stored post, as the SQL read gives them. */
const archiveOf = (store: LocalStorageStore) => ({
  ...nullEchoRepo,
  collectedPosts: async () =>
    ((await store.load("dispatches")) ?? []).map((d) => d.doc as RawDispatch),
});

async function setup(
  opts: {
    dispatches?: RawDispatch[];
    ledger?: AutonomyEvent[];
    missing?: unknown[];
    web?: WebSearch;
    drones?: unknown[];
  } = {},
) {
  const store = new LocalStorageStore();
  await store.seed("drones", (opts.drones ?? []) as never[]);
  await store.seed("candidates", []);
  await store.seed("sources", [ALPHA]);
  await store.seed("dispatches", opts.dispatches ?? []);
  const ledger = fakeLedger(opts.ledger);
  const backend = {
    kind: "postgres",
    capabilities: { revisions: true, sql: true },
    serverStorage: true,
    documents: async () => store as unknown as ServerDocumentStore,
    archiveCounts: async () => null,
  } satisfies StorageBackend;
  setServerServices({
    backend,
    ledger: ledger.repo,
    echo: archiveOf(store),
    recall: { ...nullRecallRepo, missing: async () => (opts.missing ?? NEVER_SEEN) as never },
    webSearch: opts.web ?? nullWebSearch,
  });
  return {
    events: ledger.events,
    stored: async () => ((await store.load("dispatches")) ?? []).map((d) => d.doc as RawDispatch),
  };
}

const run = (over: Parameters<typeof runGapCollection>[0] = {}) =>
  runGapCollection({ now: NOW, isPublic: async () => true, extract, pauseMs: 0, ...over });

beforeEach(() => vi.unstubAllEnvs());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setServerServices(null);
});

/** A page whose headers arrive and whose body then breaks off, as on a timeout. */
const breaksOff = () =>
  new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode("<html>"));
        c.error(new DOMException("The operation timed out", "TimeoutError"));
      },
    }),
    { status: 200, headers: { "content-type": "text/html" } },
  );

describe("a search that fails", () => {
  const systems = ["Zephyr Strike", "Morrow Lance", "Kestrel Vane", "Tundra Pike", "Onyx Heron"];
  const missing = systems.map((name, i) => ({ ...NEVER_SEEN[0]!, name, qid: `Q${i + 1}` }));
  const failing = (fails: (nth: number) => boolean) => {
    let n = 0;
    const search = vi.fn(async (_q: string) => {
      if (fails(n++)) throw new Error("no engine answered");
      return [] as WebSearchResult[];
    });
    return { search, web: { provider: "searxng", search } satisfies WebSearch };
  };

  it("is passed by, so the targets behind it are searched, and is not remembered", async () => {
    const { search, web } = failing((nth) => nth === 0);
    const h = await setup({ web, missing });
    const report = await run();
    expect(search).toHaveBeenCalledTimes(5);
    expect(h.events).toHaveLength(4);
    expect(report.reason).toBe("4 searched, 0 stored, 1 failed (no engine answered)");
  });

  it("ends the run when three fail in a row, and two in a row do not", async () => {
    const down = failing(() => true);
    const h = await setup({ web: down.web, missing });
    expect((await run()).reason).toBe("stopped: no engine answered");
    expect(down.search).toHaveBeenCalledTimes(3);
    expect(h.events).toHaveLength(0);
    const uneven = failing((nth) => nth !== 2);
    await setup({ web: uneven.web, missing });
    expect((await run()).searched).toBe(1);
    expect(uneven.search).toHaveBeenCalledTimes(5);
  });

  it("is a stopped run when there was only that one", async () => {
    await setup({ web: failing(() => true).web });
    expect((await run()).reason).toBe("stopped: no engine answered");
  });
});

describe("a page that breaks off halfway", () => {
  it("is a failed fetch, and the search is remembered instead of ending the run", async () => {
    stubFetch(() => breaksOff());
    expect(await safeGet("https://droneinsider.net/slow", async () => true)).toEqual({
      ok: false,
      reason: "fetch_failed",
    });
    const h = await setup({ web: provider([hit("https://droneinsider.net/slow")]).p });
    const report = await run();
    expect(report.reason).not.toContain("stopped");
    expect(report.searched).toBeGreaterThan(0);
    expect(report.rejected).toEqual({ fetch_failed: report.searched });
    expect(h.events).toHaveLength(report.searched);
  });
});

describe("when nothing may be searched", () => {
  it("reports a visible skip with no search and no fetch when no provider is configured", async () => {
    const calls = stubFetch(() => html(ARTICLE("Zephyr Strike")));
    const h = await setup();
    const report = await run();
    expect(report).toMatchObject({ ran: false, reason: NO_PROVIDER_REASON, searched: 0 });
    expect(NO_PROVIDER_REASON).toBe(
      "no search provider configured (set BRAVE_SEARCH_API_KEY or SEARXNG_URL)",
    );
    expect(gapsOutcome(report)).toEqual({
      status: "skipped",
      summary: NO_PROVIDER_REASON,
    });
    expect(calls).toEqual([]);
    expect(h.events).toEqual([]);
  });

  it("does nothing when the switch is off", async () => {
    vi.stubEnv("GAP_COLLECTION", "off");
    const calls = stubFetch(() => html(ARTICLE("Zephyr Strike")));
    const { p, search } = provider([hit("https://droneinsider.net/a")]);
    const h = await setup({ web: p });
    const report = await run();
    expect(report).toMatchObject({ ran: false, reason: "switched off" });
    expect(search).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect(h.events).toEqual([]);
    expect(await h.stored()).toEqual([]);
  });

  it("stops at the daily budget, counted from its own events", async () => {
    const { p, search } = provider([]);
    const used = [priorEvent("e1", 0.2, "k1"), priorEvent("e2", 0.5, "k2")];
    await setup({ web: p, ledger: used });
    const report = await run({ dailyBudget: 2 });
    expect(report).toMatchObject({ ran: false });
    expect(report.reason).toBe("daily search budget used (2 of 2)");
    expect(search).not.toHaveBeenCalled();
  });

  it("runs only what is left of the budget, and events older than a day do not count", async () => {
    const missing = ["A", "B", "C"].map((n, i) => ({
      name: `Zephyr ${n}`,
      class: "loitering munition",
      outcome: "never_seen",
      qid: `Q${i}`,
    }));
    const { p, search } = provider([]);
    const old = priorEvent("e0", 3, "other");
    await setup({ web: p, missing, ledger: [priorEvent("e1", 0.2, "k1"), old] });
    const report = await run({ dailyBudget: 3 });
    expect(report.searched).toBe(2);
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("does not search a target it searched in the last 14 days", async () => {
    const { p, search } = provider([]);
    await setup({ web: p, ledger: [priorEvent("e1", 3, "never_seen:Q1")] });
    const report = await run();
    expect(report).toMatchObject({ ran: true, searched: 0, reason: "nothing to search for" });
    expect(search).not.toHaveBeenCalled();
  });
});

describe("a search for a second source", () => {
  const GERAN = {
    id: "geran",
    name: "Geran-2",
    aliases: [],
    domain: "Air",
    origin: "RU",
    operators: [],
    propulsion: "Piston engine",
    summary: "",
    specs: [],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: "2026-10-10T00:00:00Z",
    updatedAt: "2026-10-10T00:00:00Z",
    aliasClaims: [
      {
        id: "alias-harpya1",
        alias: "Harpy-A1",
        status: "candidate",
        source: "Militarnyi · https://mil.example/1",
        firstSeen: "2026-12-05T00:00:00Z",
        autoSupport: { reports: 2, equivalenceSources: 1, rivalSources: 0 },
      },
    ],
  };
  const BOTH =
    "The Geran-2 drone, which some units call Harpy-A1, was shown to the press this week, and its makers described the airframe and the warhead in some detail.";

  it("fetches a monitored outlet's page first, and keeps only a page that carries the alias", async () => {
    // Two pages with one text would be one report: the second outlet writes its own.
    const OTHER =
      "Units in the south refer to the Geran-2 loitering munition as Harpy-A1, according to an officer who spoke to this site about how the drones are logged when they are shot down.";
    const calls = stubFetch((url) =>
      url.endsWith("/only-name")
        ? html(ARTICLE("Geran-2"))
        : html(url.includes("droneinsider") ? OTHER : BOTH),
    );
    const { p, search } = provider([
      hit("https://droneinsider.net/both"),
      hit("https://wire.example.net/only-name"),
      hit("https://wire.example.net/both"),
    ]);
    const h = await setup({ web: p, drones: [GERAN], missing: [] });
    const report = await run();
    expect(search).toHaveBeenCalledWith("Geran-2 Harpy-A1", { limit: 10 });
    // The monitored outlet's two pages before the page from an outlet nobody monitors. The list
    // of monitored hosts shaped the order of the fetches, never the query.
    expect(calls).toEqual([
      "https://wire.example.net/only-name",
      "https://wire.example.net/both",
      "https://droneinsider.net/both",
    ]);
    expect(report).toMatchObject({ ran: true, searched: 1, stored: 2 });
    expect((await h.stored()).map((d) => d.sourceName).sort()).toEqual([
      "Alpha Wire",
      "droneinsider.net",
    ]);
    expect(h.events[0]).toMatchObject({
      action: "gap_searched",
      targetId: `alias:geran:alias-harpya1#${NOW.toISOString()}`,
      after: {
        kind: "alias_second_source",
        droneId: "geran",
        alias: "Harpy-A1",
        rejected: { names_not_target: 1 },
      },
    });
  });

  it("skips the outlet that already tied the alias to the system", async () => {
    stubFetch(() => html(BOTH));
    const { p } = provider([hit("https://wire.example.net/both")]);
    const said = {
      ...GERAN,
      aliasClaims: [
        { ...GERAN.aliasClaims[0]!, source: "Alpha Wire · https://wire.example.net/1" },
      ],
    };
    const h = await setup({ web: p, drones: [said], missing: [] });
    const report = await run();
    expect(report).toMatchObject({ searched: 1, stored: 0, rejected: { same_outlet: 1 } });
    expect(await h.stored()).toEqual([]);
  });

  it("spends no fetch on the outlet that already said it, so another outlet's page is still read", async () => {
    const calls = stubFetch(() => html(BOTH));
    const { p } = provider([
      hit("https://wire.example.net/one"),
      hit("https://wire.example.net/two"),
      hit("https://wire.example.net/three"),
      hit("https://droneinsider.net/x"),
    ]);
    const said = {
      ...GERAN,
      aliasClaims: [
        { ...GERAN.aliasClaims[0]!, source: "Alpha Wire · https://wire.example.net/1" },
      ],
    };
    const h = await setup({ web: p, drones: [said], missing: [] });
    const report = await run();
    expect(calls).toEqual(["https://droneinsider.net/x"]);
    expect(report).toMatchObject({ searched: 1, stored: 1, rejected: { same_outlet: 3 } });
    expect((await h.stored()).map((d) => d.sourceName)).toEqual(["droneinsider.net"]);
  });
});

describe("a figure asked for on the maker's own site", () => {
  const ALTIUS = {
    id: "altius",
    name: "Altius-600",
    aliases: [],
    domain: "Air",
    origin: "US",
    manufacturer: "Acme Systems",
    operators: [],
    propulsion: "Electric",
    scope: "unmanned",
    summary: "",
    specs: [],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: "2026-10-10T00:00:00Z",
    updatedAt: "2026-10-10T00:00:00Z",
  };
  const NAMED = {
    id: "alpha|1",
    sourceId: "alpha",
    sourceName: "Alpha Wire",
    text: "The Altius-600 drone flew.",
    url: "https://wire.example.net/1",
    status: "processed",
    droneIds: ["altius"],
    createdAt: new Date(NOW.getTime() - DAY).toISOString(),
  } as unknown as RawDispatch;
  const makers = async () => [
    {
      id: "Q1",
      name: "Acme Systems",
      sites: ["https://www.acme-systems.com/"],
      countries: ["US"],
      about: ["drone manufacturer"],
    },
  ];

  it("keeps to that site, says so on its ledger row, and leaves the open search for the next run", async () => {
    const calls = stubFetch((url) =>
      url.endsWith("/moved")
        ? new Response(null, { status: 301, headers: { location: "https://droneinsider.net/a" } })
        : html(ARTICLE("Altius-600")),
    );
    const { p, search } = provider([
      hit("https://droneinsider.net/altius"),
      hit("https://acme-systems.com.evil-host.net/altius"),
      hit("https://www.acme-systems.com/moved"),
      hit("https://www.acme-systems.com/altius"),
    ]);
    const h = await setup({ web: p, drones: [ALTIUS], dispatches: [NAMED], missing: [] });
    const report = await run({ makers });
    expect(search).toHaveBeenCalledWith("site:acme-systems.com Altius-600", { limit: 10 });
    expect(calls).toEqual([
      "https://www.acme-systems.com/moved",
      "https://droneinsider.net/a",
      "https://www.acme-systems.com/altius",
    ]);
    expect(report).toMatchObject({ searched: 1, stored: 1, rejected: { off_site: 3 } });
    expect(h.events[0]).toMatchObject({
      targetId: `site:altius#${NOW.toISOString()}`,
      after: { key: "site:altius", figure: "range", site: "acme-systems.com", siteItem: "Q1" },
    });

    await run({ makers });
    expect(search.mock.calls[1]![0]).toBe("Altius-600 Acme Systems range km");
  });

  it("makes the open search at once when no engine answers for the site, and does not stop for it", async () => {
    stubFetch(() => html(ARTICLE("Altius-600")));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const search = vi.fn(async (q: string) => {
      if (q.startsWith("site:")) throw new Error("no engine answered");
      return [];
    });
    const many = Array.from({ length: 4 }, (_, i) => ({
      ...ALTIUS,
      id: `altius${i}`,
      name: `Altius-${600 + i}`,
    }));
    const h = await setup({
      web: { provider: "brave", search },
      drones: many,
      dispatches: [{ ...NAMED, droneIds: many.map((d) => d.id) }],
      missing: [],
    });
    expect(await run({ makers })).toMatchObject({ searched: 4, reason: "4 searched, 0 stored" });
    expect(h.events.map((e) => (e.after as { key: string }).key).sort()).toEqual(
      many.map((d) => `figure:${d.id}:range`),
    );
  });

  it("takes no address on a host of many authors", async () => {
    stubFetch(() => html(ARTICLE("Altius-600")));
    const { p, search } = provider([]);
    await setup({ web: p, drones: [ALTIUS], dispatches: [NAMED], missing: [] });
    const [maker] = await makers();
    await run({ makers: async () => [{ ...maker!, sites: ["https://acme.medium.com/"] }] });
    expect(search).toHaveBeenCalledWith("Altius-600 Acme Systems range km", { limit: 10 });
  });

  it("searches the open web when the address cannot be looked up", async () => {
    stubFetch(() => html(ARTICLE("Altius-600")));
    const { p, search } = provider([]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await setup({ web: p, drones: [ALTIUS], dispatches: [NAMED], missing: [] });
    const report = await run({
      makers: async () => {
        throw new Error("Wikidata answered 429");
      },
    });
    expect(search).toHaveBeenCalledWith("Altius-600 Acme Systems range km", { limit: 10 });
    expect(report.searched).toBe(1);
  });
});

describe("storing a result", () => {
  it("stores a page that names the system as a pending post stamped with what it was looking for", async () => {
    const calls = stubFetch((url) =>
      url === "https://www.droneinsider.net/zephyr" ? html(ARTICLE("Zephyr Strike")) : undefined,
    );
    const { p, search } = provider([hit("https://www.droneinsider.net/zephyr")]);
    const h = await setup({ web: p });
    const report = await run();
    expect(search).toHaveBeenCalledWith("Zephyr Strike loitering munition", { limit: 10 });
    expect(calls).toEqual(["https://www.droneinsider.net/zephyr"]);
    expect(report).toMatchObject({ ran: true, searched: 1, stored: 1 });
    const [post] = await h.stored();
    expect(post).toMatchObject({
      id: "gap-droneinsider-net|web:https://www.droneinsider.net/zephyr",
      sourceName: "droneinsider.net",
      status: "pending",
      collectedBy: {
        loop: "gap",
        target: "never_seen:Q1",
        query: "Zephyr Strike loitering munition",
        at: NOW.toISOString(),
      },
    });
    expect(h.events).toHaveLength(1);
    expect(h.events[0]).toMatchObject({
      action: "gap_searched",
      targetId: `never_seen:Q1#${NOW.toISOString()}`,
      verdict: "stored",
      reversible: true,
      after: {
        kind: "never_seen",
        provider: "brave",
        results: 1,
        stored: [post!.id],
        rejected: {},
      },
    });
  });

  it("gives the post the date the page states", async () => {
    stubFetch(() => html(ARTICLE("Zephyr Strike")));
    const h = await setup({
      web: provider([hit("https://www.droneinsider.net/zephyr")]).p,
    });
    await run({
      extract: async (text) => ({
        text,
        published: { value: "2022-09-08", field: "datePublished", original: "2022-09-08" },
      }),
    });
    expect((await h.stored())[0]).toMatchObject({
      publishedAt: "2022-09-08",
      provenance: { adapterId: "gap-search", sourceTimestamp: { field: "datePublished" } },
    });
  });

  it("files a page under the monitored source whose host it matches", () => {
    expect(outletFor("wire.example.net", [ALPHA]).id).toBe("alpha");
    expect(outletFor("www.wire.example.net", [ALPHA]).name).toBe("Alpha Wire");
    expect(outletFor("news.droneinsider.net", [ALPHA]).name).toBe("droneinsider.net");
    expect(outletFor("droneinsider.net", [ALPHA]).id).toBe(
      outletFor("www.droneinsider.net", [ALPHA]).id,
    );
  });

  it("stores nothing from a site whose name spells a followed outlet's", async () => {
    const lookalike = "https://alpha.wire/zephyr";
    stubFetch((url) => (url === lookalike ? html(ARTICLE("Zephyr Strike")) : undefined));
    const h = await setup({ web: provider([hit(lookalike)]).p });
    expect(await run()).toMatchObject({ stored: 0, rejected: { named_as_a_followed_outlet: 1 } });
    expect(await h.stored()).toHaveLength(0);
  });

  it("rejects, and counts, a private host, plain http, a blocklisted host, an archived URL and a page that does not name the system", async () => {
    const archived: RawDispatch = {
      id: "alpha|1",
      sourceId: "alpha",
      sourceName: "Alpha Wire",
      externalId: "1",
      url: "https://droneinsider.net/seen?utm_source=x",
      text: "already here",
      createdAt: NOW.toISOString(),
      status: "processed",
    };
    const calls = stubFetch((url) =>
      url.endsWith("/other") ? html(ARTICLE("Some Other System")) : html(ARTICLE("Zephyr Strike")),
    );
    const { p } = provider([
      hit("https://10.0.0.5/a"),
      hit("https://intranet.local/a"),
      hit("https://app.corp.internal/a"),
      hit("http://droneinsider.net/plain"),
      hit("https://twitter.com/x/status/1"),
      hit("https://droneinsider.net/seen"),
      hit("https://droneinsider.net/other"),
    ]);
    const h = await setup({ web: p, dispatches: [archived] });
    const report = await run();
    expect(calls).toEqual(["https://droneinsider.net/other"]);
    expect(report.stored).toBe(0);
    expect(h.events[0]!.after).toMatchObject({
      stored: [],
      rejected: {
        private_host: 3,
        not_https: 1,
        blocked_host: 1,
        already_archived: 1,
        names_not_target: 1,
      },
    });
    expect(h.events[0]!.verdict).toBe("nothing_kept");
    expect(await h.stored()).toEqual([archived]);
  });

  it("rejects a page that is not about drones at all, and one with no article text", async () => {
    const calls = stubFetch((url) =>
      url.endsWith("/cooking")
        ? html("Zephyr Strike is also the name of a cocktail served at the bar downtown.")
        : html("x"),
    );
    const { p } = provider([
      hit("https://food.example.org/cooking"),
      hit("https://food.example.org/empty"),
    ]);
    const h = await setup({ web: p });
    await run();
    expect(calls).toHaveLength(2);
    expect(h.events[0]!.after).toMatchObject({ rejected: { not_relevant: 1, no_article_text: 1 } });
  });

  it("fetches at most three results per target", async () => {
    let n = 0;
    const calls = stubFetch(() => {
      n++;
      const filler = Array.from({ length: 60 }, (_, i) => `w${(n * 7919 + i * 104729) % 1000003}`);
      return html(`${ARTICLE("Zephyr Strike")} ${filler.join(" ")}`);
    });
    const { p } = provider([1, 2, 3, 4, 5].map((i) => hit(`https://site${i}.example.org/zephyr`)));
    const h = await setup({ web: p });
    const report = await run();
    expect(calls).toHaveLength(3);
    expect(report.stored).toBe(3);
    expect(h.events[0]!.after).toMatchObject({ results: 5, rejected: { over_cap: 2 } });
  });
});

describe("fetching what a search result points at", () => {
  it("does not follow a redirect to a private host", async () => {
    const calls = stubFetch((url) =>
      url === "https://droneinsider.net/go"
        ? new Response(null, { status: 302, headers: { location: "https://192.168.1.1/admin" } })
        : html(ARTICLE("Zephyr Strike")),
    );
    const page = await safeGet("https://droneinsider.net/go", async () => true);
    expect(page).toEqual({ ok: false, reason: "private_host" });
    expect(calls).toEqual(["https://droneinsider.net/go"]);
  });

  it("does not follow a redirect to http, to a blocklisted host or past three hops", async () => {
    stubFetch(
      () => new Response(null, { status: 301, headers: { location: "http://droneinsider.net/b" } }),
    );
    expect(await safeGet("https://droneinsider.net/a", async () => true)).toEqual({
      ok: false,
      reason: "not_https",
    });
    stubFetch(() => new Response(null, { status: 301, headers: { location: "https://t.me/x" } }));
    expect(await safeGet("https://droneinsider.net/a", async () => true)).toMatchObject({
      ok: false,
    });
    stubFetch((url) => new Response(null, { status: 302, headers: { location: `${url}x` } }));
    expect(await safeGet("https://droneinsider.net/a", async () => true)).toEqual({
      ok: false,
      reason: "too_many_redirects",
    });
  });

  it("follows a redirect to another public https page", async () => {
    stubFetch((url) =>
      url.endsWith("/a")
        ? new Response(null, { status: 301, headers: { location: "/b" } })
        : html("the page"),
    );
    expect(await safeGet("https://droneinsider.net/a", async () => true)).toEqual({
      ok: true,
      html: "the page",
      url: "https://droneinsider.net/b",
    });
  });

  it("refuses a host that resolves to a private address, a non-page type and an oversized body", async () => {
    const calls = stubFetch(() => html("x"));
    expect(await safeGet("https://droneinsider.net/a", async () => false)).toEqual({
      ok: false,
      reason: "private_host",
    });
    expect(calls).toEqual([]);
    stubFetch(
      () => new Response("%PDF", { status: 200, headers: { "content-type": "application/pdf" } }),
    );
    expect(await safeGet("https://droneinsider.net/a", async () => true)).toEqual({
      ok: false,
      reason: "not_html",
    });
    stubFetch(() => html("x".repeat(2_100_000)));
    expect(await safeGet("https://droneinsider.net/a", async () => true)).toEqual({
      ok: false,
      reason: "too_large",
    });
  });

  it("checks the url itself: https, a public dotted host, no credentials, no odd port", () => {
    const reason = (u: string) => {
      const c = checkFetchUrl(u);
      return c.ok ? "ok" : c.reason;
    };
    expect(reason("https://example.org/a")).toBe("ok");
    expect(reason("http://example.org/a")).toBe("not_https");
    expect(reason("https://localhost/a")).toBe("private_host");
    expect(reason("https://127.0.0.1/a")).toBe("private_host");
    expect(reason("https://[::1]/a")).toBe("private_host");
    expect(reason("https://example.org:8443/a")).toBe("private_host");
    expect(reason("https://user:pw@example.org/a")).toBe("private_host");
    expect(reason("https://printer.local/a")).toBe("private_host");
    expect(reason("https://youtube.com/watch")).toBe("blocked_host");
    expect(reason("javascript:alert(1)")).toBe("not_https");
  });

  it("knows which addresses are not public", () => {
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.0.9",
      "169.254.169.254",
      "100.64.0.1",
      "::1",
      "fd00::1",
      "fe80::1",
      "::ffff:10.0.0.1",
      // The same loopback address written in hex inside a v6 one, and through NAT64.
      "::ffff:7f00:1",
      "64:ff9b::7f00:1",
      // Compatible, 6to4 around a private one, multicast, link-local with a zone, site-local.
      "::127.0.0.1",
      "::7f00:1",
      "0:0:0:0:0:0:7f00:1",
      "2002:7f00:1::",
      "2002:c0a8:101::1",
      "ff02::1",
      "fe80::1%eth0",
      "febf::1",
      "fec0::1",
      "not an address",
      "192.0.0.8",
      "192.0.2.10",
    ])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of [
      "8.8.8.8",
      "172.32.0.1",
      "93.184.216.34",
      "2606:4700::1111",
      "::ffff:8.8.8.8",
      "2002:808:808::1",
      "2a00:1450:4001:82a::200e",
      "2001:db9:1:2:3:4:5:6",
      // Public hosting inside 192.0/16: a blog platform many outlets publish on.
      "192.0.78.24",
    ])
      expect(isPrivateAddress(ip), ip).toBe(false);
  });
});

describe("registry", () => {
  it("has its task, switch and cron as specified", () => {
    const task = SCHEDULED_TASKS.find((t) => t.name === "sources:gaps");
    expect(task).toMatchObject({
      cron: "3 */6 * * *",
      label: "Gap collection",
      switch: "gap_collection",
    });
    expect(AUTONOMY_SWITCH_NAMES).toContain("gap_collection");
    expect(task!.does).toMatch(/takes a search back from its Ledger row/);
  });

  it("formats a run for the task log", () => {
    expect(
      gapsOutcome({ ran: true, reason: "2 searched, 1 stored", searched: 2, stored: 1 }),
    ).toEqual({
      status: "ok",
      summary: "2 search(es), 1 post(s) stored for analysis (2 searched, 1 stored)",
    });
  });
});
