// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drone } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { restoreRelation } from "@/shared/infra/catalog-operations";
import { BREAKER_CATEGORIES } from "@/shared/infra/identity/invariants.server";
import {
  MAX_RELATION_DEMOTIONS_PER_RUN,
  RELATION_DEMOTION_ACTOR,
  runRelationPromotion,
} from "@/shared/infra/identity/relation-promotion.server";
import { decisionWithdrawal } from "@/shared/infra/identity/withdraw-decision.server";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullVerificationRepo } from "@/shared/infra/null-repos/verification";
import { serverServices, setServerServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";

const NOW = new Date("2026-12-06T12:00:00Z");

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
    specs: [],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: "",
    updatedAt: "",
    ...over,
  }) as Drone;

const row = (id: string, outlet: string, text: string): VerificationPostRow => ({
  id,
  sourceName: outlet,
  url: `https://example.test/${id}`,
  text,
  contentHash: null,
});

const stating = [
  row("p1", "Militarnyi", "The Geran-3 is a jet-powered variant of the Geran-2."),
  row("p2", "TWZ", "Geran-3, an upgraded version of Geran-2, flew again."),
];
const reviewed = {
  at: "2026-12-05T00:00:00Z",
  claims: 1,
  posts: 2,
  aliases: 0,
  relations: [
    {
      kind: "variant_of" as const,
      other: "Geran-2",
      otherId: "geran-2",
      quote: "The Geran-3 is a jet-powered variant of the Geran-2.",
      postId: "p1",
    },
  ],
};

async function setup(drones: Drone[], posts: VerificationPostRow[]) {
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
    stored: async (id: string) =>
      ((await store.load("drones")) ?? []).find((d) => d.doc.id === id)!.doc,
  };
}

beforeEach(() => vi.unstubAllEnvs());
afterEach(() => {
  vi.unstubAllEnvs();
  setServerServices(null);
});

const catalog = () => [
  drone("geran-3", "Geran-3", { identityReview: reviewed }),
  drone("geran-2", "Geran-2"),
];

describe("runRelationPromotion", () => {
  it("makes a variant of what two independent sources state, and writes the ledger", async () => {
    const env = await setup(catalog(), stating);
    const r = await runRelationPromotion({ now: NOW });
    expect(r.applied).toEqual(["geran-3/rel-geran-2-variant_of"]);
    const saved = await env.stored("geran-3");
    expect(saved.variantOfId).toBe("geran-2");
    expect(saved.relations?.[0]).toMatchObject({
      status: "verified",
      auto: { sources: 2, conflictSources: 0 },
      wroteLegacy: true,
    });
    expect(env.events.map((e) => [e.action, e.reversible])).toEqual([
      ["relation_auto_applied", true],
    ]);
  });

  it("reads the child with the most tension first", async () => {
    const proposal = (other: string, otherId: string) => ({
      ...reviewed,
      relations: [{ ...reviewed.relations[0]!, other, otherId }],
    });
    const env = await setup(
      [
        drone("a-1", "Alpha-1", { identityReview: proposal("Alpha", "a") }),
        drone("a", "Alpha"),
        drone("b-1", "Bravo-1", {
          identityReview: proposal("Bravo", "b"),
          aliasClaims: [
            {
              id: "alias-x",
              alias: "Other",
              status: "candidate",
              firstSeen: "",
              conflictWithDroneIds: ["a"],
            },
          ],
        }),
        drone("b", "Bravo"),
      ],
      [],
    );
    expect(await runRelationPromotion({ now: NOW, maxChecks: 1 })).toMatchObject({ checked: 1 });
    expect((await env.stored("b-1")).relations?.[0]?.autoCheckedAt).toBe(NOW.toISOString());
    expect((await env.stored("a-1")).relations).toBeUndefined();
  });

  it("does nothing when the switch is off", async () => {
    vi.stubEnv("IDENTITY_AUTOAPPLY", "off");
    const env = await setup(catalog(), stating);
    expect(await runRelationPromotion({ now: NOW })).toMatchObject({ ran: false, applied: [] });
    expect((await env.stored("geran-3")).variantOfId).toBeUndefined();
    expect(env.events).toEqual([]);
  });

  it("keeps too little support as a candidate with the review's quote, and waits a day", async () => {
    const env = await setup(catalog(), stating.slice(0, 1));
    expect(await runRelationPromotion({ now: NOW })).toMatchObject({ checked: 1, applied: [] });
    const saved = await env.stored("geran-3");
    expect(saved.variantOfId).toBeUndefined();
    expect(saved.relations?.[0]).toMatchObject({
      status: "candidate",
      evidence: "The Geran-3 is a jet-powered variant of the Geran-2.",
      autoCheckedAt: NOW.toISOString(),
    });
    expect((await runRelationPromotion({ now: new Date(NOW.getTime() + 3_600_000) })).checked).toBe(
      0,
    );
  });

  it("takes the relation back, and its legacy link, when a source states a conflict", async () => {
    const env = await setup(catalog(), stating);
    await runRelationPromotion({ now: NOW });
    setServerServices(null);
    const env2 = await setup(
      [
        ((): Drone => {
          const d = catalog()[0]!;
          return { ...d, variantOfId: "geran-2" };
        })(),
        drone("geran-2", "Geran-2"),
      ].map((d) =>
        d.id === "geran-3"
          ? {
              ...d,
              relations: [
                {
                  id: "rel-geran-2-variant_of",
                  targetSystemId: "geran-2",
                  kind: "variant_of" as const,
                  status: "verified" as const,
                  date: "2026-12-01T00:00:00Z",
                  wroteLegacy: true,
                  auto: {
                    at: "2026-12-01T00:00:00Z",
                    reports: 2,
                    sources: 2,
                    conflictSources: 0,
                    quotes: [],
                  },
                },
              ],
            }
          : d,
      ),
      [...stating, row("p3", "Rybar", "The Geran-2 is a variant of the Geran-3.")],
    );
    const r = await runRelationPromotion({ now: NOW });
    expect(r.revoked).toEqual(["geran-3/rel-geran-2-variant_of"]);
    const saved = await env2.stored("geran-3");
    expect(saved.variantOfId).toBeUndefined();
    expect(saved.relations?.[0]).toMatchObject({
      status: "candidate",
      auto: { revokedAt: NOW.toISOString() },
    });
    expect(env2.events.map((e) => e.action)).toEqual(["relation_auto_unapplied"]);
    expect(env.events).toHaveLength(1);
  });

  it("never touches a pair an analyst has ruled on", async () => {
    const d = catalog();
    d[0] = {
      ...d[0]!,
      relations: [
        {
          id: "rel-geran-2-variant_of",
          targetSystemId: "geran-2",
          kind: "variant_of",
          status: "rejected",
          date: "2026-11-01T00:00:00Z",
          review: { verdict: "rejected", by: "analyst", at: "2026-11-02T00:00:00Z" },
        },
      ],
    };
    const env = await setup(d, stating);
    expect((await runRelationPromotion({ now: NOW })).applied).toEqual([]);
    expect((await env.stored("geran-3")).variantOfId).toBeUndefined();
  });
});

describe("a stored relation the catalogue's own links contradict", () => {
  const copy = (parent: string, over = {}) => ({
    id: `rel-${parent}-variant_of`,
    targetSystemId: parent,
    kind: "variant_of" as const,
    status: "verified" as const,
    date: "2026-11-02T00:00:00Z",
    notes: "carried over from the catalogue's earlier links",
    ...over,
  });

  it("goes back to candidate, clears the parent's list, and is not restated", async () => {
    const env = await setup(
      [
        drone("f-35a", "F-35A", { variantOfId: "f-35", relations: [copy("f-16")] }),
        drone("f-35", "F-35"),
        drone("f-16", "F-16", { variantIds: ["f-35a", "f-16v"] }),
        drone("f-16v", "F-16V", { variantOfId: "f-16", relations: [copy("f-16")] }),
      ],
      [],
    );
    const r = await runRelationPromotion({ now: NOW });
    expect(r.demoted).toEqual(["f-35a/rel-f-16-variant_of"]);
    const child = await env.stored("f-35a");
    expect(child).toMatchObject({ variantOfId: "f-35", relations: [{ status: "candidate" }] });
    expect((await env.stored("f-16")).variantIds).toEqual(["f-16v"]);
    expect((await env.stored("f-16v")).relations![0]!.status).toBe("verified");
    expect(env.events).toMatchObject([
      {
        action: "relation_auto_demoted",
        reversible: true,
        before: { status: "verified", parent: "f-16", variantOfId: "f-35", listedByParent: true },
        after: { status: "candidate", variantOfId: "f-35", listedByParent: false },
      },
    ]);
    expect((await runRelationPromotion({ now: NOW })).demoted).toEqual([]);
  });

  it("of two entries that name each other, keeps the modification as the variant", async () => {
    const env = await setup(
      [
        drone("f-35", "F-35", { variantOfId: "f-35a", relations: [copy("f-35a")] }),
        drone("f-35a", "F-35A", { variantOfId: "f-35", relations: [copy("f-35")] }),
      ],
      [],
    );
    expect((await runRelationPromotion({ now: NOW })).demoted).toEqual([
      "f-35/rel-f-35a-variant_of",
    ]);
    expect((await env.stored("f-35")).variantOfId).toBeUndefined();
    expect((await env.stored("f-35a")).variantOfId).toBe("f-35");
  });

  it("leaves an analyst's relation, one the loop approved, and one nothing contradicts", async () => {
    const review = { verdict: "confirmed" as const, by: "analyst" as const, at: "2026-11-03" };
    const auto = { at: NOW.toISOString(), reports: 2, sources: 2, conflictSources: 0, quotes: [] };
    await setup(
      [
        drone("a1", "A-1", { variantOfId: "b", relations: [copy("c", { review })] }),
        drone("a2", "A-2", { variantOfId: "b", relations: [copy("c", { auto })] }),
        drone("a3", "A-3", { relations: [copy("c")] }),
        drone("b", "Bravo"),
        drone("c", "Charlie"),
      ],
      [],
    );
    const r = await runRelationPromotion({ now: NOW });
    expect([r.revoked, r.demoted]).toEqual([[], []]);
  });

  describe("that neither a name nor a maker ties", () => {
    const pair = (over: Partial<Drone> = {}) => [
      drone("kinzhal", "Kinzhal", {
        manufacturer: "Perm Powder Plant",
        variantOfId: "tor",
        relations: [copy("tor")],
        ...over,
      }),
      drone("tor", "Tor", { manufacturer: "Almaz-Antey", variantIds: ["kinzhal"] }),
    ];
    const apart = [
      row("k1", "Militarnyi", "A MiG-31 carried the Kinzhal missile."),
      row("k2", "TWZ", "The plant makes parts for the Kinzhal. A Tor stood nearby."),
    ];
    const both = [
      row("k3", "Naval News", "The Kinzhal is the Tor at sea."),
      row("k4", "CSIS", "Russia sails the Kinzhal, a Tor for ships."),
    ];
    const later = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);

    it("goes back to candidate when reports never name the two together, until they state the relation", async () => {
      const posts = [...apart];
      const env = await setup(pair(), posts);
      expect((await runRelationPromotion({ now: NOW })).demoted).toEqual([
        "kinzhal/rel-tor-variant_of",
      ]);
      const child = await env.stored("kinzhal");
      expect(child.variantOfId).toBeUndefined();
      expect(child.relations![0]).toMatchObject({
        status: "candidate",
        demotedAuto: { together: 0, clearedLink: true, clearedListing: true },
      });
      expect(env.events[0]!.reason).toContain("0 of the 2 independent sources");

      // Not read again within the day, and two sentences that list both say nothing of a variant.
      expect((await runRelationPromotion({ now: later(1) })).checked).toBe(0);
      posts.push(
        row("k5", "RFE/RL", "Russia fired Kinzhal missiles and lost a Tor launcher."),
        row("k6", "ISW", "Two Tor systems burned; the Kinzhal was launched, and a Tor radar hit."),
      );
      const listed = await runRelationPromotion({ now: later(25) });
      expect([listed.demotionsWithdrawn, listed.applied]).toEqual([[], []]);
      posts.push(
        row("k7", "Naval News", "The Kinzhal is a naval variant of the Tor."),
        row("k8", "CSIS", "The Kinzhal, a version of the Tor, sails on frigates."),
      );
      expect((await runRelationPromotion({ now: later(50) })).applied).toEqual([
        "kinzhal/rel-tor-variant_of",
      ]);
      expect((await env.stored("kinzhal")).relations![0]!.status).toBe("verified");
    });

    it("is put back when the two turn out to have one maker", async () => {
      const env = await setup(pair(), apart);
      await runRelationPromotion({ now: NOW });
      const store = (await serverServices().backend.documents()) as unknown as LocalStorageStore;
      const row = (await store.load("drones"))!.find((d) => d.doc.id === "kinzhal")!;
      await store.put("drones", { ...(row.doc as Drone), manufacturer: "Almaz-Antey" }, row.rev);
      expect((await runRelationPromotion({ now: later(1) })).demotionsWithdrawn).toEqual([
        "kinzhal/rel-tor-variant_of",
      ]);
      expect((await env.stored("tor")).variantIds).toEqual(["kinzhal"]);
    });

    it("costs no check once an analyst has rejected it", async () => {
      const no = { verdict: "rejected" as const, by: "analyst" as const, at: "2026-12-06" };
      const demotedAuto = { at: "2026-12-05T00:00:00Z", reason: "untied", together: 0 };
      await setup(
        pair({
          relations: [copy("tor", { status: "rejected", review: no, demotedAuto })],
        }),
        apart,
      );
      for (const h of [0, 1, 2])
        expect((await runRelationPromotion({ now: later(h) })).checked).toBe(0);
    });

    it.each([
      ["two sources name them together", pair(), [...apart, ...both]],
      ["one source writes of it at all", pair(), apart.slice(0, 1)],
      ["they have one maker", pair({ manufacturer: "Almaz-Antey Corporation" }), apart],
      ["one name holds the other", pair({ name: "Tor-M2" }), apart],
    ])("stays when %s", async (_why, drones, posts) => {
      const env = await setup(drones, posts);
      expect((await runRelationPromotion({ now: NOW })).demoted).toEqual([]);
      expect((await env.stored("kinzhal")).relations![0]!.status).toBe("verified");
    });
  });

  it("reads no contradiction from a link that was turned down", async () => {
    const no = { verdict: "rejected" as const, by: "analyst" as const, at: "2026-11-03" };
    await setup(
      [
        drone("a", "A-1", {
          variantOfId: "b",
          relations: [copy("c"), copy("b", { status: "rejected", review: no })],
        }),
        drone("b", "Bravo"),
        drone("c", "Charlie"),
      ],
      [],
    );
    expect((await runRelationPromotion({ now: NOW })).demoted).toEqual([]);
  });

  /** Two that name each other, so the return clears the entry's own link and the parent's listing. */
  const pair = () => [
    drone("f-35", "F-35", { variantOfId: "f-35a", relations: [copy("f-35a")] }),
    drone("f-35a", "F-35A", {
      variantOfId: "f-35",
      variantIds: ["f-35"],
      relations: [copy("f-35")],
    }),
  ];
  const stands = (child: Drone, parent: Drone) => {
    expect(child).toMatchObject({ variantOfId: "f-35a", relations: [{ status: "verified" }] });
    expect(parent.variantIds).toEqual(["f-35"]);
  };

  it("is put back whole by the breaker, and not returned again", async () => {
    const env = await setup(pair(), []);
    await runRelationPromotion({ now: NOW });
    expect(await env.stored("f-35a")).toMatchObject({ variantIds: [] });
    const category = BREAKER_CATEGORIES.find((c) => c.name === "relation_demotions")!;
    expect(category).toMatchObject({
      loop: RELATION_DEMOTION_ACTOR,
      applied: "relation_auto_demoted",
      max: MAX_RELATION_DEMOTIONS_PER_RUN,
    });
    const ref = category.refOf("f-35/rel-f-35a-variant_of")!;
    const documents = await serverServices().backend.documents();
    const rows = new Map(((await documents.load("drones")) ?? []).map((r) => [r.doc.id, r]));
    const w = decisionWithdrawal(documents, rows, NOW.toISOString(), "identity:invariants");
    expect(await w.withdraw(ref, "breaker: paused")).toBe(true);
    expect(await w.withdraw(ref, "breaker: paused")).toBe(false);
    stands(await env.stored("f-35"), await env.stored("f-35a"));
    expect((await runRelationPromotion({ now: NOW })).demoted).toEqual([]);
    expect(env.events.map((e) => e.action)).toEqual([
      "relation_auto_demoted",
      "relation_demotion_withdrawn",
    ]);
  });

  it("is put back whole by an analyst, who keeps it, and the ledger says so once", async () => {
    const env = await setup(pair(), []);
    await runRelationPromotion({ now: NOW });
    const drones = new LocalDroneRepository();
    await drones.attach(await serverServices().backend.documents());
    const id = "rel-f-35a-variant_of";
    expect(restoreRelation("f-35", id, { drones })).toBeDefined();
    expect(restoreRelation("f-35", id, { drones })).toBeUndefined();
    await drones.flush();
    stands(await env.stored("f-35"), await env.stored("f-35a"));
    expect((await env.stored("f-35")).relations![0]!.review?.verdict).toBe("confirmed");
    const r = await runRelationPromotion({ now: NOW });
    expect([r.demoted, r.demotionsWithdrawn]).toEqual([[], [`f-35/${id}`]]);
    expect((await runRelationPromotion({ now: NOW })).demotionsWithdrawn).toEqual([]);
    expect(env.events[1]).toMatchObject({
      action: "relation_demotion_withdrawn",
      actorKind: "analyst",
    });
  });

  it("comes back when the links stop contradicting it, not when the entry's own link is gone", async () => {
    const run = async (own: string | undefined) => {
      const env = await setup(
        [
          drone("f-35a", "F-35A", { variantOfId: "f-35", relations: [copy("viper")] }),
          drone("f-35", "F-35"),
          drone("viper", "Viper"),
        ],
        [],
      );
      await runRelationPromotion({ now: NOW });
      const documents = await serverServices().backend.documents();
      const row = (await documents.load("drones"))!.find((x) => x.doc.id === "f-35a")!;
      const { variantOfId: _was, ...rest } = row.doc;
      await documents.put("drones", { ...rest, ...(own ? { variantOfId: own } : {}) }, row.rev);
      const r = await runRelationPromotion({ now: NOW });
      return [r.demotionsWithdrawn.length, (await env.stored("f-35a")).relations![0]!.status];
    };
    expect(await run("viper")).toEqual([1, "verified"]);
    expect(await run(undefined)).toEqual([0, "candidate"]);
  });

  it("goes back when the two are numbered models of one series, and stays there", async () => {
    const env = await setup(
      [
        drone("ch-7", "CH-7", { variantOfId: "ch-47", relations: [copy("ch-47")] }),
        drone("ch-47", "CH-47"),
        drone("f-16v", "F-16 Block 70", { variantOfId: "f-16", relations: [copy("f-16")] }),
        drone("f-16", "F-16"),
        drone("geran-5k", "Geran-5K", { variantOfId: "geran-5", relations: [copy("geran-5")] }),
        drone("geran-5", "Geran-5", { variantOfId: "geran", relations: [copy("geran")] }),
        drone("geran", "Geran", { systemClass: "family" }),
      ],
      [],
    );
    const r = await runRelationPromotion({ now: NOW, maxDemote: 9 });
    expect(r.demoted).toEqual(["ch-7/rel-ch-47-variant_of"]);
    expect((await env.stored("ch-7")).variantOfId).toBeUndefined();
    expect(env.events[0]!.reason).toMatch(/numbered models of one series/);
    expect(await runRelationPromotion({ now: NOW, maxDemote: 9 })).toMatchObject({
      demoted: [],
      demotionsWithdrawn: [],
    });
  });

  describe("that stood on an alias since taken back", () => {
    const taken = {
      id: "alias-jetshahed",
      alias: "jet Shahed",
      status: "candidate" as const,
      kind: "legacy" as const,
      firstSeen: "2026-10-09T00:00:00Z",
      demotedAuto: {
        at: NOW.toISOString(),
        ownerId: "geran",
        ownerName: "Geran",
        apart: [],
        reports: 0,
        equivalenceSources: 0,
        posts: [],
      },
    };
    const run = async (name: string, over: Partial<Drone>) => {
      await setup(
        [
          drone("x", name, {
            manufacturer: "MBDA",
            variantOfId: "geran-2",
            relations: [copy("geran-2")],
            aliasClaims: [taken],
            ...over,
          }),
          drone("geran-2", "Geran-2", {
            variantOfId: "geran",
            manufacturer: "Alabuga",
            aliases: ["Shahed-136"],
          }),
          drone("geran", "Geran", { systemClass: "family" }),
        ],
        [],
      );
      return (await runRelationPromotion({ now: NOW })).demoted.length;
    };

    it("goes back when neither the name nor the maker ties the two", async () => {
      expect(await run("OWE 500+", {})).toBe(1);
    });

    it("stays while the alias is still the entry's", async () => {
      const { demotedAuto: _was, ...held } = taken;
      expect(await run("OWE 500+", { aliasClaims: [{ ...held, status: "verified" }] })).toBe(0);
    });

    it("goes back also when an analyst has rejected the alias, not when one has approved it", async () => {
      const review = (verdict: "rejected" | "confirmed") => ({
        ...taken,
        status: verdict === "rejected" ? ("rejected" as const) : ("verified" as const),
        review: { verdict, by: "analyst" as const, at: NOW.toISOString() },
      });
      expect(await run("OWE 500+", { aliasClaims: [review("rejected")] })).toBe(1);
      expect(await run("OWE 500+", { aliasClaims: [review("confirmed")] })).toBe(0);
    });

    it("stays when the name, the maker or a missing maker leaves a tie", async () => {
      expect(await run("Shahed-131", {})).toBe(0);
      expect(await run("OWE 500+", { manufacturer: "Alabuga" })).toBe(0);
      expect(await run("OWE 500+", { manufacturer: undefined as never })).toBe(0);
    });
  });
});
