// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aliasView, returnAlias, setAsideAlias } from "@/entities/drone/alias-claims";
import {
  aliasNameIndex,
  aliasQueueCounts,
  aliasStanding,
  aliasStandings,
  dueNow,
  returnReason,
  setAsideMarker,
} from "@/entities/drone/alias-standing";
import { catalogueView } from "@/entities/drone/identity-group";
import type { AliasClaim, Drone } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { createCatalogMutations } from "@/shared/infra/catalog/mutations";
import { aliasAutoTrust, runAliasPromotion } from "@/shared/infra/identity/alias-promotion.server";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullVerificationRepo } from "@/shared/infra/null-repos/verification";
import { setServerServices } from "@/shared/infra/server-services.server";
import { aliasesOutcome } from "@/shared/infra/task-runs.server";
import {
  LocalCandidateRepository,
  LocalDroneRepository,
} from "@/shared/infra/storage/local-repository";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { browserDroneLock } from "./fixtures/browser-drone-lock";

const NOW = new Date("2026-12-06T12:00:00Z");
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY).toISOString();

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "IR",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "",
  updatedAt: "",
  ...over,
});

const claim = (alias: string, over: Partial<AliasClaim> = {}): AliasClaim => ({
  id: `alias-${alias.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
  alias,
  status: "candidate",
  firstSeen: daysAgo(40),
  ...over,
});

const verifiedShahed: AliasClaim = {
  id: "alias-shahed-136",
  alias: "Shahed-136",
  status: "verified",
  kind: "legacy",
  firstSeen: daysAgo(90),
};

/** Geran-2, which answers to Shahed-136, beside Lancet, a different system. */
const catalogue = (geranClaims: AliasClaim[]): Drone[] => [
  drone("geran-2", "Geran-2", {
    aliases: ["Shahed-136"],
    aliasClaims: [verifiedShahed, ...geranClaims],
  }),
  drone("lancet", "Lancet", { origin: "RU" }),
];

const standingOf = (alias: string, geranClaims: AliasClaim[] = [claim(alias)], now = NOW) => {
  const view = catalogueView(catalogue(geranClaims));
  const geran = view.find((d) => d.id === "geran-2")!;
  const c = geranClaims.find((x) => x.alias === alias)!;
  return aliasStanding(c, geran, aliasNameIndex(view), { now: now.getTime() });
};

describe("alias standings", () => {
  it("calls a name plus qualifier words a description, with the sentence the analyst reads", () => {
    for (const alias of [
      "Shahed-136-type",
      "older Shahed-136",
      "Iranian-designed Shahed-136 drones",
      "turbojet-powered Shahed-136 variants",
      "Geran-2 attack drones",
      "реактивний безпілотник типу Geran-2",
    ]) {
      const s = standingOf(alias);
      expect(s?.standing, alias).toBe("descriptive");
      expect(s?.resolves).toMatch(/not a name\. It is set aside on 20\d\d-\d\d-\d\d|next run/);
    }
    const s = standingOf("older Shahed-136")!;
    expect(s.label).toBe("A description, not a name");
    expect(s.reason).toBe("a description of Shahed-136 (older), not a name");
    // A week from the day it arrived (40 days ago): already due.
    expect(s.resolves).toContain("set aside on the next run");
    expect(s.resolves).toContain("comes back if a later report ties it to this system");
  });

  it("does not call a real name that merely contains a qualifier word a description", () => {
    for (const alias of [
      "Geran-2M", // a variant letter is identity
      "Shahed-238", // another number
      "Lancet-3 Strike", // the number, not the qualifier, decides
      "Kamikaze Hawk", // a qualifier beside a word that is no catalogue name
      "Silent Eagle", // two ordinary words, no known name
      "Hero-120", // a name nothing in the catalogue carries
      "Shaheds", // the plain name inflected waits under the ordinary rules
      "шахіди",
      "Гераньки",
    ]) {
      const s = standingOf(alias);
      expect(s?.standing, alias).not.toBe("descriptive");
    }
  });

  it("leaves a name equal to another system's to that system's name, not to a description", () => {
    const s = standingOf("Lancet");
    expect(s?.standing).toBe("other_system");
    expect(s?.reason).toBe("it is the name of Lancet");
    expect(s?.resolves).toContain("It is set aside");
    expect(s?.resolves).toContain("an analyst can still file it under that system");
    // The plural of another system's name is the same name inflected.
    expect(standingOf("Lancets")?.standing).toBe("other_system");
    // What the entry itself answers to is never another system's name.
    expect(standingOf("Shahed-136")?.standing).not.toBe("other_system");
  });

  it("waits for a second source, and says how many it has", () => {
    const fresh = standingOf("Zorro", [claim("Zorro", { firstSeen: daysAgo(3) })])!;
    expect(fresh.standing).toBe("awaiting_second_source");
    expect(fresh.reason).toBe("fewer than 2 independent sources tie it to this system");
    expect(fresh.resolves).toContain(
      "a second independent outlet that ties it to this system approves it",
    );
    expect(fresh.resolves).toContain(
      `set aside on ${new Date(NOW.getTime() + 27 * DAY).toISOString().slice(0, 10)}`,
    );
    const known = standingOf("Zorro", [
      claim("Zorro", {
        firstSeen: daysAgo(3),
        autoSupport: { reports: 4, equivalenceSources: 1, rivalSources: 0 },
      }),
    ])!;
    expect(known.reason).toBe("1 of 2 independent sources tie it to this system");
  });

  it("calls a claim contested when sources tie it to another system as well", () => {
    const s = standingOf("Zorro", [
      claim("Zorro", { autoSupport: { reports: 3, equivalenceSources: 1, rivalSources: 2 } }),
    ])!;
    expect(s.standing).toBe("contested");
    expect(s.reason).toBe("2 source(s) tie it to another system as well");
    expect(s.resolves).toContain("comes back if a later report ties it to this system alone");
  });

  it("falls due at 7 days for the name-shape standings and 30 for the others", () => {
    const at = (days: number) => ({ firstSeen: daysAgo(days) });
    expect(standingOf("older Shahed-136", [claim("older Shahed-136", at(6))])?.ageOut?.due).toBe(
      NOW.getTime() + 1 * DAY,
    );
    expect(standingOf("Lancet", [claim("Lancet", at(6))])?.ageOut?.due).toBe(NOW.getTime() + DAY);
    const supported = { autoSupport: { reports: 1, equivalenceSources: 1, rivalSources: 0 } };
    expect(standingOf("Zorro", [claim("Zorro", { ...at(6), ...supported })])?.ageOut?.due).toBe(
      NOW.getTime() + 24 * DAY,
    );
  });

  it("gives no standing to a claim that is not an unreviewed candidate", () => {
    expect(standingOf("Zorro", [claim("Zorro", { status: "verified" })])).toBeUndefined();
    expect(
      standingOf("Zorro", [
        claim("Zorro", {
          status: "rejected",
          review: { verdict: "rejected", by: "analyst", at: "x" },
        }),
      ]),
    ).toBeUndefined();
  });

  it("sets nothing aside while the switch is off: the standing says an analyst decides", () => {
    const view = catalogueView(catalogue([claim("older Shahed-136")]));
    const geran = view.find((d) => d.id === "geran-2")!;
    const s = aliasStanding(geran.aliasClaims![1]!, geran, aliasNameIndex(view), {
      now: NOW.getTime(),
      drain: false,
    })!;
    expect(s.ageOut).toBeUndefined();
    expect(s.resolves).toContain("No rule sets it aside; an analyst decides.");
  });

  it("does not age out a claim the system itself withdrew", () => {
    const s = standingOf("Zorro", [
      claim("Zorro", {
        auto: {
          at: daysAgo(60),
          reports: 2,
          equivalenceSources: 2,
          rivalSources: 0,
          quotes: [],
          revokedAt: daysAgo(10),
        },
      }),
    ])!;
    expect(s.ageOut).toBeUndefined();
  });

  it("needs the loop to have read the archive before an age-based standing falls due", () => {
    const c = claim("Zorro");
    const s = standingOf("Zorro", [c])!;
    expect(dueNow(c, s, NOW.getTime())).toBeUndefined();
    const read = { ...c, autoSupport: { reports: 0, equivalenceSources: 0, rivalSources: 0 } };
    const s2 = standingOf("Zorro", [read])!;
    expect(setAsideMarker(read, s2, NOW.getTime())).toMatchObject({
      standing: "awaiting_second_source",
      equivalenceSources: 0,
    });
    // A description needs no reading.
    const d = claim("older Shahed-136");
    expect(dueNow(d, standingOf("older Shahed-136", [d]), NOW.getTime())).toBeDefined();
  });
});

describe("a set-aside claim", () => {
  const base = () => catalogue([claim("older Shahed-136")])[0]!;
  const marker = {
    at: NOW.toISOString(),
    standing: "descriptive" as const,
    reason: "a description of Shahed-136 (older), not a name",
    equivalenceSources: 0,
  };

  it("stays a candidate that resolves nothing, and is not an analyst's verdict", () => {
    const next = setAsideAlias(base(), "alias-older-shahed-136", marker)!;
    const c = next.aliasClaims!.find((x) => x.alias === "older Shahed-136")!;
    expect(c.status).toBe("candidate");
    expect(c.review).toBeUndefined();
    expect(c.setAside).toEqual(marker);
    expect(aliasView(next)).toEqual(["Shahed-136"]);
    expect(aliasQueueCounts(next.aliasClaims!)).toEqual({ waiting: 0, setAside: 1 });
  });

  it("never feeds the earned trust that stops the loop, whatever the number set aside", () => {
    const plain = aliasAutoTrust([base()]);
    const claims = Array.from({ length: 40 }, (_, i) =>
      claim(`older Shahed-136 ${i}`, { setAside: marker }),
    );
    const many = aliasAutoTrust([drone("x", "X", { aliasClaims: claims })]);
    expect(many).toEqual(plain);
    expect(many.state).not.toBe("distrusted");
  });

  it("is never written over an analyst's verdict", () => {
    const ruled = drone("x", "X", {
      aliasClaims: [
        claim("older Shahed-136", {
          status: "rejected",
          review: { verdict: "rejected", by: "analyst", at: "t" },
        }),
      ],
    });
    expect(setAsideAlias(ruled, "alias-older-shahed-136", marker)).toBe(ruled);
    const confirmed = drone("x", "X", {
      aliasClaims: [
        claim("older Shahed-136", {
          status: "verified",
          review: { verdict: "confirmed", by: "analyst", at: "t" },
        }),
      ],
    });
    expect(setAsideAlias(confirmed, "alias-older-shahed-136", marker)).toBe(confirmed);
    // Returning never touches a verdict either.
    const withReview = { ...ruled.aliasClaims![0]!, setAside: marker };
    const back = returnAlias({ ...ruled, aliasClaims: [withReview] }, withReview.id, "analyst")!;
    expect(back.aliasClaims![0]!.review?.verdict).toBe("rejected");
    expect(back.aliasClaims![0]!.status).toBe("rejected");
  });

  it("returns when an analyst says so, restarting the age clock", () => {
    const aside = setAsideAlias(base(), "alias-older-shahed-136", marker)!;
    const later = new Date(NOW.getTime() + 10 * DAY).toISOString();
    const back = returnAlias(aside, "alias-older-shahed-136", "analyst", later)!;
    const c = back.aliasClaims!.find((x) => x.alias === "older Shahed-136")!;
    expect(c.setAside).toMatchObject({ returnedAt: later, returnedBy: "analyst" });
    expect(c.review).toBeUndefined();
    expect(aliasQueueCounts(back.aliasClaims!)).toEqual({ waiting: 1, setAside: 0 });
    // Seven days from the return, not from the day it arrived.
    const view = catalogueView([back]);
    const s = aliasStanding(c, view[0]!, aliasNameIndex(view), { now: NOW.getTime() + 10 * DAY })!;
    expect(s.ageOut!.due).toBe(NOW.getTime() + 17 * DAY);
    expect(dueNow(c, s, NOW.getTime() + 10 * DAY)).toBeUndefined();
  });

  it("returns on its own when its name-shape reason stops holding, or a later report brings a source", () => {
    const aside = {
      ...claim("Lancet"),
      setAside: { ...marker, standing: "other_system" as const },
    };
    const nothing = catalogueView([drone("geran-2", "Geran-2", { aliasClaims: [aside] })]);
    const s = aliasStanding(aside, nothing[0]!, aliasNameIndex(nothing), { now: NOW.getTime() });
    // Nobody answers to "Lancet" any more: it is not another system's name.
    expect(returnReason(aside, s)).toBe("standing");
    const waiting = {
      ...claim("Zorro"),
      setAside: { ...marker, standing: "awaiting_second_source" as const, equivalenceSources: 1 },
    };
    expect(returnReason(waiting, undefined, { equivalenceSources: 1 })).toBeUndefined();
    expect(returnReason(waiting, undefined, { equivalenceSources: 2 })).toBe("support");
    // A returned claim is not returned twice, and an analyst's verdict is final.
    const gone = { ...waiting, setAside: { ...waiting.setAside, returnedAt: "t" } };
    expect(returnReason(gone, undefined, { equivalenceSources: 5 })).toBeUndefined();
    const ruled = {
      ...waiting,
      review: { verdict: "rejected" as const, by: "analyst" as const, at: "t" },
    };
    expect(returnReason(ruled, undefined, { equivalenceSources: 5 })).toBeUndefined();
  });
});

describe("the dossier and the Return operation", () => {
  beforeEach(() => localStorage.clear());

  it("returns a set-aside claim that sits on a merged-away entry, as the analyst's act", async () => {
    const aside = {
      ...claim("older Shahed-136"),
      setAside: { at: "t", standing: "descriptive" as const, reason: "r", equivalenceSources: 0 },
    };
    const seed = [
      drone("geran", "Geran-2"),
      drone("shahed", "Shahed-136", {
        mergedInto: "geran",
        mergedAt: "t",
        mergedBy: "analyst",
        aliasClaims: [aside],
      }),
    ];
    const store = new LocalStorageStore(browserDroneLock());
    await store.seed("drones", seed);
    await store.seed("candidates", []);
    const drones = new LocalDroneRepository();
    const candidates = new LocalCandidateRepository();
    await Promise.all([drones.attach(store), candidates.attach(store)]);
    const catalog = createCatalogMutations({ drones, candidates });
    const shown = catalogueView(drones.list()).find((d) => d.id === "geran")!;
    expect(aliasQueueCounts(shown.aliasClaims!)).toEqual({ waiting: 0, setAside: 1 });
    catalog.returnAlias("geran", aside.id);
    const c = drones.get("shahed")!.aliasClaims![0]!;
    expect(c.setAside).toMatchObject({ returnedBy: "analyst" });
    expect(c.review).toBeUndefined();
    expect(c.status).toBe("candidate");
    expect(drones.get("geran")!.aliasClaims).toBeUndefined();
  });
});

// The loop, with the archive and the ledger faked.
const row = (id: string, sourceName: string, text: string): VerificationPostRow => ({
  id,
  sourceName,
  url: `https://example.test/${id}`,
  text,
  contentHash: null,
});

async function setup(drones: Drone[], posts: VerificationPostRow[] = []) {
  const store = new LocalStorageStore();
  await store.seed("drones", drones);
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
    verification: { ...nullVerificationRepo, postsMentioning: async () => posts },
    ledger: { ...nullLedgerRepo, append: async (e) => (events.push(e), null) },
  });
  return {
    events,
    claims: async (id = "geran-2") =>
      (((await store.load("drones")) ?? []).find((d) => d.doc.id === id)!.doc as Drone)
        .aliasClaims ?? [],
  };
}

beforeEach(() => vi.unstubAllEnvs());
afterEach(() => {
  vi.unstubAllEnvs();
  setServerServices(null);
});

describe("the alias loop sets standings aside", () => {
  const claims = () => [
    claim("older Shahed-136"),
    claim("Lancet"),
    claim("Zorro"),
    claim("Fresh older Shahed-136", { firstSeen: daysAgo(2) }),
  ];

  it("sets aside what is due, writes one ledger event, and approves nothing", async () => {
    const env = await setup(catalogue(claims()));
    const r = await runAliasPromotion({ now: NOW });
    const by = Object.fromEntries((await env.claims()).map((c) => [c.alias, c]));
    expect(by["older Shahed-136"]!.setAside).toMatchObject({ standing: "descriptive" });
    expect(by["Lancet"]!.setAside).toMatchObject({ standing: "other_system" });
    // The loop read the archive for Zorro this run, found nothing, and it is 40 days old.
    expect(by["Zorro"]!.setAside).toMatchObject({
      standing: "awaiting_second_source",
      equivalenceSources: 0,
    });
    expect(by["Fresh older Shahed-136"]!.setAside).toBeUndefined();
    for (const c of Object.values(by)) {
      expect(c.review).toBeUndefined();
      if (c.alias !== "Shahed-136") expect(c.status).toBe("candidate");
    }
    expect(r.setAside).toHaveLength(3);
    const setAside = env.events.filter((e) => e.action === "alias_set_aside");
    expect(setAside).toHaveLength(1);
    expect(setAside[0]).toMatchObject({ actorKind: "system", reversible: true });
    expect(setAside[0]!.after).toMatchObject({
      setAside: 3,
      byStanding: { descriptive: 1, other_system: 1, awaiting_second_source: 1 },
    });
    expect(env.events.some((e) => e.action === "alias_auto_applied")).toBe(false);
    expect(aliasesOutcome(r).summary).toContain("3 set aside");
  });

  it("does exactly what the page says it will: the loop and the dossier read one function", async () => {
    const stored = catalogue(claims());
    // The page's view of the same data: the claims that fall due now are the ones the loop sets aside.
    const view = catalogueView(stored);
    const geran = view.find((d) => d.id === "geran-2")!;
    const standings = aliasStandings(geran, aliasNameIndex(view), { now: NOW.getTime() });
    const due = [...standings.entries()]
      .filter(([, s]) => s.ageOut && s.ageOut.due <= NOW.getTime())
      .map(([id]) => id)
      .sort();
    expect(due).toEqual(["alias-lancet", "alias-older-shahed-136", "alias-zorro"]);
    const env = await setup(stored);
    await runAliasPromotion({ now: NOW });
    const aside = (await env.claims())
      .filter((c) => c.setAside)
      .map((c) => c.id)
      .sort();
    // Zorro is due by age and set aside once the loop has read the archive for it.
    expect(aside).toEqual(due);
    // The rest are still waiting, and the page counts them so.
    expect(aliasQueueCounts(await env.claims())).toEqual({ waiting: 1, setAside: 3 });
  });

  it("sets nothing aside when alias_drain is off, and still approves by the gate", async () => {
    vi.stubEnv("ALIAS_DRAIN", "off");
    const env = await setup(catalogue(claims()));
    const r = await runAliasPromotion({ now: NOW });
    expect(r.setAside).toEqual([]);
    expect((await env.claims()).some((c) => c.setAside)).toBe(false);
    expect(env.events.some((e) => e.action === "alias_set_aside")).toBe(false);
  });

  it("changes nothing when identity_autoapply is off either", async () => {
    vi.stubEnv("IDENTITY_AUTOAPPLY", "off");
    const env = await setup(catalogue(claims()));
    await runAliasPromotion({ now: NOW });
    expect((await env.claims()).some((c) => c.setAside)).toBe(false);
  });

  it("leaves an analyst's verdict alone", async () => {
    const ruled = claim("older Shahed-136", {
      status: "rejected",
      review: { verdict: "rejected", by: "analyst", at: daysAgo(3) },
    });
    const env = await setup(catalogue([ruled, claim("Lancet")]));
    await runAliasPromotion({ now: NOW });
    const by = Object.fromEntries((await env.claims()).map((c) => [c.alias, c]));
    expect(by["older Shahed-136"]).toEqual(ruled);
    expect(by["Lancet"]!.setAside).toBeDefined();
  });

  it("brings a set-aside claim back when a later report adds a source, and not before", async () => {
    const aside = claim("Zorro", {
      autoCheckedAt: daysAgo(3),
      autoSupport: { reports: 1, equivalenceSources: 0, rivalSources: 0 },
      setAside: {
        at: daysAgo(2),
        standing: "awaiting_second_source",
        reason: "fewer than 2 independent sources tie it to this system",
        equivalenceSources: 0,
      },
    });
    // No new report: it stays set aside and nothing is written.
    let env = await setup(catalogue([aside]));
    let r = await runAliasPromotion({ now: NOW });
    expect(r.returned).toEqual([]);
    expect(
      (await env.claims()).find((c) => c.alias === "Zorro")!.setAside!.returnedAt,
    ).toBeUndefined();
    setServerServices(null);

    // One independent source now ties it to the system: it returns (the gate still needs two).
    env = await setup(catalogue([aside]), [
      row("p1", "Militarnyi", "Geran-2 (Zorro) struck Kyiv overnight."),
    ]);
    r = await runAliasPromotion({ now: NOW });
    const c = (await env.claims()).find((x) => x.alias === "Zorro")!;
    expect(r.returned).toEqual(["geran-2/alias-zorro"]);
    expect(c.status).toBe("candidate");
    expect(c.review).toBeUndefined();
    expect(c.setAside).toMatchObject({ returnedAt: NOW.toISOString(), returnedBy: "support" });
    expect(c.autoSupport).toMatchObject({ equivalenceSources: 1 });
    const ev = env.events.find((e) => e.action === "alias_set_aside")!;
    expect(ev.after).toMatchObject({ setAside: 0, returned: 1, returnedBy: { support: 1 } });
    // Back among the waiting, the age clock restarted: not set aside again today.
    expect(aliasQueueCounts(await env.claims())).toEqual({ waiting: 1, setAside: 0 });
    expect(r.setAside).toEqual([]);
  });

  it("approves a set-aside claim the gate now passes, and drops the marker", async () => {
    const aside = claim("Geran-2", {
      autoCheckedAt: daysAgo(3),
      setAside: {
        at: daysAgo(2),
        standing: "awaiting_second_source",
        reason: "r",
        equivalenceSources: 0,
      },
    });
    const env = await setup(catalogue([aside]), [
      row("p1", "Militarnyi", "Geran-2 (Shahed-136) struck Kyiv overnight."),
      row("p2", "TWZ", "Iran's Shahed-136, also known as Geran-2, was used again."),
    ]);
    const r = await runAliasPromotion({ now: NOW });
    expect(r.applied).toEqual(["geran-2/alias-geran-2"]);
    const c = (await env.claims()).find((x) => x.alias === "Geran-2")!;
    expect(c.status).toBe("verified");
    expect(c.setAside).toBeUndefined();
    expect(c.review).toBeUndefined();
  });
});
