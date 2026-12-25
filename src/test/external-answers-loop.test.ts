// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { EvaluationRepo, ExternalAnswerRow } from "@/shared/contracts/evaluation-repo";
import type { LedgerRecord, LedgerRepo } from "@/shared/contracts/ledger-repo";
import type { ProbeRow } from "@/shared/contracts/probe-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { AutonomyEvent } from "@/shared/contracts/verification";
import type { PostTextRow, VerificationRepo } from "@/shared/contracts/verification-repo";
import {
  externalAnswersStatus,
  externalProbeFixtures,
  runExternalAnswers,
  spellings,
  undoExternalAnswer,
} from "@/shared/infra/evaluation/external-answers.server";
import { externalOutcome } from "@/shared/infra/task-runs.server";
import {
  searchQuery,
  WikidataRateLimitedError,
  WikidataTooLargeError,
  type WikidataClient,
} from "@/shared/infra/evaluation/wikidata.server";
import { nullEvaluationRepo } from "@/shared/infra/null-repos/evaluation";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullProbeRepo } from "@/shared/infra/null-repos/probes";
import { nullVerificationRepo } from "@/shared/infra/null-repos/verification";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { wd } from "./external-answers-fixtures";

const AT = "2026-12-01T00:00:00.000Z";
const NOW = new Date("2026-12-19T02:17:00Z");

const claim = (post: string, kmh: number): SpecClaim => ({
  id: `c-${post}`,
  value: kmh,
  raw: `${kmh} km/h`,
  normalized: { raw: `${kmh} km/h`, canonicalValue: kmh, canonicalUnit: "km/h", confidence: 1 },
  source: "Outlet",
  sourceId: post,
  evidence: `a top speed of ${kmh} km/h`,
  date: "2026-11-01",
});

const drone = (id: string, name: string, claims: SpecClaim[]): Drone =>
  ({
    id,
    name,
    aliases: [],
    domain: "Air",
    origin: "TR",
    operators: [],
    propulsion: "",
    summary: "",
    specs: [
      {
        key: "max_speed",
        label: "Max speed",
        semantic: "speed.max",
        canonicalUnit: "km/h",
        discoveredBy: "ai",
        claims,
      },
    ],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: AT,
    updatedAt: AT,
  }) as unknown as Drone;

const DRONES = [
  drone("tb2-0001", "Bayraktar TB2", [claim("p1", 130)]),
  drone("orlan-0002", "Orlan-10", [claim("p2", 150)]),
];
const POSTS = new Map([
  ["p1", "The Bayraktar TB2 reached a top speed of 130 km/h in the trial."],
  ["p2", "The Orlan-10 has a top speed of 150 km/h, its maker says."],
]);

/** A Wikidata that answers from a table; `failEntities` makes every entities call throw. */
function fakeWikidata(
  entities: Record<string, unknown>,
  opts: { failEntities?: boolean; failProps?: string } = {},
) {
  const calls: string[] = [];
  const client: WikidataClient = {
    async search(names) {
      calls.push(`search:${names.join(",")}`);
      return Object.values(entities).flatMap((e) => {
        const x = e as { id: string };
        const name = names.find((n) => JSON.stringify(e).includes(`"${n}"`));
        return name ? [{ id: x.id, name }] : [];
      });
    },
    async entities(ids, props) {
      calls.push(`entities:${props}:${ids.join(",")}`);
      if (opts.failEntities || opts.failProps === props) throw new Error("Wikidata answered 503");
      return Object.fromEntries(ids.map((id) => [id, entities[id] ?? { id, missing: "" }]));
    },
  };
  return { client, calls };
}

const ITEMS = (tb2Knots = 70) => ({
  Q1: wd.entity("Q1", "Bayraktar TB2", {
    p279: ["Q484000"],
    figures: { P2052: [wd.qty(tb2Knots, "Q128822")] },
  }),
  Q2: wd.entity("Q2", "Orlan-10", {
    p279: ["Q484000"],
    figures: { P2052: [wd.qty(150, "Q180154")] },
  }),
});

function memoryLedger() {
  const events: AutonomyEvent[] = [];
  let n = 0;
  let t = Date.parse("2026-12-10T00:00:00Z");
  const repo: LedgerRepo = {
    ...nullLedgerRepo,
    async append(r: LedgerRecord) {
      const id = `ev-${++n}`;
      t += 1000;
      events.push({
        id,
        at: new Date(t).toISOString(),
        action: r.action as AutonomyEvent["action"],
        actor: r.actor,
        actorKind: r.actorKind as AutonomyEvent["actorKind"],
        targetCollection: r.targetCollection,
        targetId: r.targetId,
        ...(r.reason ? { reason: r.reason } : {}),
        reversible: r.reversible,
      });
      return id;
    },
    async markReversed(withdrawal, applied, collection, id) {
      const w = [...events].reverse().find((e) => e.action === withdrawal && e.targetId === id);
      const a = events.find(
        (e) =>
          e.action === applied &&
          e.targetCollection === collection &&
          e.targetId === id &&
          !e.reversedBy,
      );
      if (a && w) a.reversedBy = w.id;
    },
    async byActions(actions, limit) {
      return events.filter((e) => actions.includes(e.action)).slice(-limit);
    },
  };
  return { events, repo, kinds: (k: string) => events.filter((e) => e.action === k) };
}

function memoryCorpus() {
  const rows: ExternalAnswerRow[] = [];
  const repo: EvaluationRepo = {
    ...nullEvaluationRepo,
    externalAnswers: async () => rows.map((r) => ({ ...r })),
    async insertExternalAnswer({ id, fixture, decidedBy }) {
      // As the store: a new version only over a superseded one (the latest version is read).
      const at = rows.findIndex((r) => r.id === id);
      if (at >= 0 && rows[at]!.status !== "superseded") return false;
      if (at >= 0) rows.splice(at, 1);
      rows.unshift({
        id,
        status: "approved",
        fixture: JSON.parse(JSON.stringify(fixture)),
        observedAt: new Date(AT),
        decidedAt: new Date(AT),
        decidedBy,
      });
      return true;
    },
    async withdrawExternalAnswer(id, status, decidedBy) {
      const r = rows.find((x) => x.id === id && x.status === "approved");
      if (!r) return false;
      Object.assign(r, { status, decidedBy, decidedAt: new Date(AT) });
      return true;
    },
  };
  return { rows, repo };
}

async function setup(drones: Drone[] = DRONES, probeRows: ProbeRow[] = []) {
  const store = new LocalStorageStore();
  await store.seed("drones", drones);
  const ledger = memoryLedger();
  const corpus = memoryCorpus();
  const verification: VerificationRepo = {
    ...nullVerificationRepo,
    postTexts: async (ids): Promise<PostTextRow[]> =>
      ids.flatMap((id) =>
        POSTS.has(id) ? [{ id, text: POSTS.get(id)!, created_at: new Date(AT) }] : [],
      ),
  };
  setServerServices({
    backend: {
      kind: "postgres",
      capabilities: { revisions: true, sql: true },
      serverStorage: true,
      documents: async () => store as unknown as ServerDocumentStore,
      archiveCounts: async () => null,
    } satisfies StorageBackend,
    ledger: ledger.repo,
    evaluation: corpus.repo,
    verification,
    probes: { ...nullProbeRepo, since: async () => probeRows },
  });
  return { ledger, corpus };
}

beforeEach(() => vi.unstubAllEnvs());
afterEach(() => {
  vi.unstubAllEnvs();
  setServerServices(null);
});

describe("the nightly external-answers loop", () => {
  it("reads and writes nothing with the switch off, and the probes leave the answers out", async () => {
    const { corpus, ledger } = await setup();
    const { client } = fakeWikidata(ITEMS());
    await runExternalAnswers({ now: NOW, client });
    expect(corpus.rows).toHaveLength(1);

    vi.stubEnv("EXTERNAL_ANSWERS", "off");
    const off = fakeWikidata(ITEMS(90));
    const r = await runExternalAnswers({ now: NOW, client: off.client });
    expect(r).toMatchObject({ ran: false, reason: "EXTERNAL_ANSWERS=off" });
    expect(off.calls).toEqual([]);
    expect(corpus.rows.map((x) => x.status)).toEqual(["approved"]);
    expect(ledger.events).toHaveLength(1);
    expect(await externalProbeFixtures()).toEqual([]);
  });

  it("adds one answer on a fresh ledger (cap 1), with Wikidata's value and a ledger event", async () => {
    const { corpus, ledger } = await setup();
    const r = await runExternalAnswers({ now: NOW, client: fakeWikidata(ITEMS()).client });
    expect(r).toMatchObject({ ran: true, matched: 2, cap: 1 });
    expect(r.added).toHaveLength(1);
    expect(corpus.rows).toHaveLength(1);
    const fx = corpus.rows[0]!.fixture as { expect: unknown; expectNames: unknown; text: string };
    expect(fx.expect).toEqual([{ semantic: "speed.max", value: 129.64, unit: "km/h" }]);
    expect(fx.expectNames).toEqual(["Bayraktar TB2"]);
    expect(fx.text).toBe(POSTS.get("p1"));
    const [added] = ledger.kinds("external_answer_added");
    expect(added).toMatchObject({ actor: "evaluation:external", targetId: r.added[0] });
    expect(added!.reason).toContain("Q1");

    const probes = await externalProbeFixtures();
    expect(probes.map((p) => p.id)).toEqual(r.added);
  });

  it("does not add the same answer twice", async () => {
    const { corpus } = await setup();
    await runExternalAnswers({ now: NOW, client: fakeWikidata(ITEMS()).client });
    await runExternalAnswers({ now: NOW, client: fakeWikidata(ITEMS()).client });
    // The second run adds the other item's answer (cap 1), not the first one again.
    expect(
      corpus.rows.map((r) => (r.fixture as { external: { item: string } }).external.item).sort(),
    ).toEqual(["Q1", "Q2"]);
  });

  it("withdraws an answer when Wikidata states another figure, and links the withdrawal", async () => {
    const { corpus, ledger } = await setup([DRONES[0]!]);
    const first = await runExternalAnswers({ now: NOW, client: fakeWikidata(ITEMS()).client });
    const r = await runExternalAnswers({ now: NOW, client: fakeWikidata(ITEMS(90)).client });
    expect(r.withdrawn).toEqual(first.added);
    expect(corpus.rows[0]!.status).toBe("superseded");
    const [w] = ledger.kinds("external_answer_withdrawn");
    expect(w!.reason).toContain("now 90 kn");
    expect(ledger.kinds("external_answer_added")[0]!.reversedBy).toBe(w!.id);
  });

  it("withdraws nothing when Wikidata cannot be read", async () => {
    const { corpus } = await setup([DRONES[0]!]);
    await runExternalAnswers({ now: NOW, client: fakeWikidata(ITEMS()).client });
    const r = await runExternalAnswers({
      now: NOW,
      client: fakeWikidata(ITEMS(90), { failEntities: true }).client,
    });
    expect(r.withdrawn).toEqual([]);
    expect(r.failures).toBeGreaterThan(0);
    expect(corpus.rows[0]!.status).toBe("approved");
  });

  it("withdraws nothing for not matching when a class read failed", async () => {
    const items = (fail: boolean) =>
      fakeWikidata(
        {
          Q1: wd.entity("Q1", "Bayraktar TB2", {
            p279: ["Q77"],
            figures: { P2052: [wd.qty(70, "Q128822")] },
          }),
          Q77: wd.entity("Q77", "UCAV", { p279: ["Q484000"] }),
        },
        fail ? { failProps: "claims" } : {},
      ).client;
    const { corpus } = await setup([DRONES[0]!]);
    expect((await runExternalAnswers({ now: NOW, client: items(false) })).added).toHaveLength(1);
    const r = await runExternalAnswers({ now: NOW, client: items(true) });
    expect(r.withdrawn).toEqual([]);
    expect(corpus.rows[0]!.status).toBe("approved");
  });

  it("withdraws nothing for not matching when the search for the entry failed", async () => {
    // Its class is five steps up: only the search, which knows an item's class, can tell.
    const chain = Object.fromEntries(
      ["Q71", "Q72", "Q73", "Q74"].map((q, i, all) => [
        q,
        wd.entity(q, q, { p279: [all[i + 1] ?? "Q484000"] }),
      ]),
    );
    const { client } = fakeWikidata({
      Q1: wd.entity("Q1", "Bayraktar TB2", {
        p279: ["Q71"],
        figures: { P2052: [wd.qty(70, "Q128822")] },
      }),
      ...chain,
    });
    const { corpus } = await setup([DRONES[0]!]);
    expect((await runExternalAnswers({ now: NOW, client })).added).toHaveLength(1);
    const failing: WikidataClient = {
      ...client,
      search: async () => Promise.reject(new Error("Wikidata answered 500")),
    };
    const r = await runExternalAnswers({ now: NOW, client: failing });
    expect(r).toMatchObject({ withdrawn: [], cutShort: true });
    expect(corpus.rows[0]!.status).toBe("approved");
  });

  it("asks for a name however it is spaced, so a twin written otherwise is seen", () => {
    expect(spellings("Orlan-10")).toEqual(["Orlan-10", "Orlan10", "Orlan 10"]);
    expect(spellings("Bayraktar TB2")).toEqual(
      expect.arrayContaining(["Bayraktar TB-2", "Bayraktar TB 2", "Bayraktar-TB2"]),
    );
    expect(spellings("Орлан 10")).toContain("Орлан-10");
  });

  it("reads around an item too large to read, and leaves it unread", async () => {
    const items = {
      ...ITEMS(),
      Q9: wd.entity("Q9", "Bayraktar TB2", { p31: ["Q6256"] }),
    };
    const { client } = fakeWikidata(items);
    const entities = client.entities.bind(client);
    client.entities = async (ids, props) => {
      if (ids.includes("Q9")) throw new WikidataTooLargeError("Wikidata answer too large");
      return entities(ids, props);
    };
    await setup([DRONES[0]!]);
    const r = await runExternalAnswers({ now: NOW, client });
    expect(r).toMatchObject({ items: 1, matched: 1, failures: 0 });
    expect(r.added).toHaveLength(1);
  });

  it("searches the whole catalogue in one query, and stops asking once Wikidata limits it", async () => {
    await setup();
    const { client, calls } = fakeWikidata(ITEMS());
    const r = await runExternalAnswers({ now: NOW, client });
    expect(calls.filter((c) => c.startsWith("search:"))).toHaveLength(1);
    expect(calls[0]).toContain("Orlan-10,Orlan10,Orlan 10,Bayraktar TB2");
    expect(r.cutShort).toBeUndefined();
    expect(externalOutcome(r).status).toBe("ok");

    let asked = 0;
    const limited: WikidataClient = {
      search: client.search,
      entities: async () => {
        asked++;
        throw new WikidataRateLimitedError("Wikidata answered 429");
      },
    };
    const cut = await runExternalAnswers({ now: NOW, client: limited });
    expect(asked).toBe(1);
    expect(cut).toMatchObject({ cutShort: true, withdrawn: [] });
    expect(externalOutcome(cut)).toMatchObject({ status: "alert" });
    expect(externalOutcome(cut).summary).toMatch(/^Nothing done: Wikidata limited the requests/);
  });

  it("asks for a name as data, whatever it holds", () => {
    const query = searchQuery(['X" } DELETE { ?s ?p ?o } #\\', "Орлан-10"]);
    expect(query).toContain('"X\\" } DELETE { ?s ?p ?o } #\\\\"@en');
    expect(query).toContain('"Орлан-10"@ru "Орлан-10"@uk');
  });

  it("lets the owner take an answer back, and never pairs that item and post again", async () => {
    const { corpus, ledger } = await setup([DRONES[0]!]);
    const { added } = await runExternalAnswers({ now: NOW, client: fakeWikidata(ITEMS()).client });
    expect(await undoExternalAnswer(added[0]!)).toEqual({ withdrawn: true, reason: "taken back" });
    expect(await undoExternalAnswer(added[0]!)).toMatchObject({ withdrawn: false });
    expect(corpus.rows[0]!.status).toBe("rejected");
    expect(ledger.kinds("external_answer_withdrawn")[0]).toMatchObject({
      actor: "analyst",
      actorKind: "analyst",
    });
    const again = await runExternalAnswers({ now: NOW, client: fakeWikidata(ITEMS()).client });
    expect(again.added).toEqual([]);
    expect(await externalProbeFixtures()).toEqual([]);
  });

  it("adds an answer again once Wikidata states the figure again", async () => {
    const { corpus } = await setup([DRONES[0]!]);
    const first = await runExternalAnswers({ now: NOW, client: fakeWikidata(ITEMS()).client });
    await runExternalAnswers({ now: NOW, client: fakeWikidata(ITEMS(90)).client });
    expect(corpus.rows[0]!.status).toBe("superseded");
    const again = await runExternalAnswers({ now: NOW, client: fakeWikidata(ITEMS()).client });
    expect(again.added).toEqual(first.added);
    expect(corpus.rows.map((r) => r.status)).toEqual(["approved"]);
  });

  it("withdraws nothing for not matching when the maker could not be read", async () => {
    const withMaker = (fail: boolean) =>
      fakeWikidata(
        {
          Q1: wd.entity("Q1", "Bayraktar TB2", {
            p279: ["Q484000"],
            p176: ["Q50"],
            figures: { P2052: [wd.qty(70, "Q128822")] },
          }),
          Q50: wd.entity("Q50", "Baykar"),
        },
        fail ? { failProps: "labels" } : {},
      ).client;
    const tb2 = { ...DRONES[0]!, manufacturer: "Baykar" } as Drone;
    const { corpus } = await setup([tb2]);
    expect((await runExternalAnswers({ now: NOW, client: withMaker(false) })).added).toHaveLength(
      1,
    );
    const r = await runExternalAnswers({ now: NOW, client: withMaker(true) });
    expect(r.withdrawn).toEqual([]);
    expect(corpus.rows[0]!.status).toBe("approved");
  });

  it("can take back an answer whose post id is a long web address", async () => {
    const url = `web:https://example.org/${"news/".repeat(60)}tb2?ref=~x`;
    POSTS.set(url, POSTS.get("p1")!);
    try {
      const { corpus } = await setup([drone("tb2-0001", "Bayraktar TB2", [claim(url, 130)])]);
      const { added } = await runExternalAnswers({
        now: NOW,
        client: fakeWikidata(ITEMS()).client,
      });
      expect(added).toHaveLength(1);
      expect(added[0]!.length).toBeLessThan(80);
      expect(await undoExternalAnswer(added[0]!)).toEqual({
        withdrawn: true,
        reason: "taken back",
      });
      expect(corpus.rows[0]!.status).toBe("rejected");
      expect((corpus.rows[0]!.fixture as { external: { postId: string } }).external.postId).toBe(
        url,
      );
    } finally {
      POSTS.delete(url);
    }
  });

  it("does not match an item the catalogue has two entries for", async () => {
    const twin = drone("tb2-twin-0003", "TB-2", [claim("p1", 130)]);
    (twin as { aliases: string[] }).aliases = ["Bayraktar TB2"];
    const { corpus } = await setup([DRONES[0]!, twin]);
    const r = await runExternalAnswers({ now: NOW, client: fakeWikidata(ITEMS()).client });
    expect(r.matched).toBe(0);
    expect(corpus.rows).toEqual([]);
  });
});

describe("the page's status", () => {
  it("counts the answers, the source and what the probes made of them", async () => {
    const probe = (over: Partial<ProbeRow>): ProbeRow => ({
      runId: "r",
      probedAt: AT,
      fixtureId: "external-wikidata-Q1-p1-x",
      fixtureKind: "external",
      language: "en",
      route: "m",
      outcome: "queued",
      kind: "figure",
      family: "speed",
      semantic: "speed.max",
      expected: "speed.max = 129.64 km/h",
      result: "ok",
      ...over,
    });
    const rows: ProbeRow[] = [];
    await setup([DRONES[0]!], rows);
    const { added } = await runExternalAnswers({ now: NOW, client: fakeWikidata(ITEMS()).client });
    rows.push(
      probe({ fixtureId: added[0]! }),
      // An older reading of the same check, a git post, and an answer no longer in force.
      probe({ fixtureId: added[0]!, probedAt: "2026-11-30T00:00:00.000Z", result: "missed" }),
      probe({ fixtureKind: "positive", fixtureId: "git-1", result: "wrong" }),
      probe({ result: "wrong" }),
    );
    const s = await externalAnswersStatus();
    expect(s).toMatchObject({
      enabled: true,
      source: "Wikidata",
      active: 1,
      figures: 1,
      systems: 1,
      byProperty: [{ property: "P2052", label: "speed", figures: 1 }],
      probes: { checks: 1, ok: 1, missed: 0, wrong: 0, posts: 1 },
    });
    expect(s.answers[0]).toMatchObject({
      item: "Q1",
      itemUrl: "https://www.wikidata.org/wiki/Q1",
      droneName: "Bayraktar TB2",
      name: "Bayraktar TB2",
    });
  });
});
