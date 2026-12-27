// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import type { StorageBackend } from "@/shared/contracts/backend";
import type { LedgerRecord } from "@/shared/contracts/ledger-repo";
import type { ServerDocumentStore } from "@/shared/contracts/store";
import { nullLedgerRepo } from "@/shared/infra/null-repos/ledger";
import { nullVerificationRepo } from "@/shared/infra/null-repos/verification";
import { setServerServices } from "@/shared/infra/server-services.server";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { verifyDrone } from "@/entities/drone/verification";
import { verdictMoves } from "@/shared/infra/verification/backfill";
import {
  rejudgeCatalogue,
  REJUDGE_CAP,
  runServerVerification,
} from "@/shared/infra/verification/verify.server";

const AT = "2026-12-01T00:00:00.000Z";
const POST = "Lancet-3 and the Kubik were on show. The range is 40 km.";

const entry = (id: string, name: string, claims: SpecClaim[] = []): Drone =>
  ({
    id,
    name,
    aliases: [],
    domain: "Air",
    origin: "RU",
    operators: [],
    propulsion: "Unknown",
    summary: "",
    specs: claims.length
      ? [
          {
            key: "range",
            label: "Range",
            unit: "km",
            semantic: "range.max",
            canonicalUnit: "km",
            discoveredBy: "ai",
            claims,
          },
        ]
      : [],
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: AT,
    updatedAt: AT,
  }) as unknown as Drone;

const figure = (over: Partial<SpecClaim> = {}): SpecClaim =>
  ({
    id: "c1",
    value: 40,
    raw: "40 km",
    source: "Outlet",
    sourceId: "p1",
    date: "2026-11-01",
    evidence: "The range is 40 km",
    ...over,
  }) as SpecClaim;

async function setup(drones: Drone[]) {
  const store = new LocalStorageStore();
  await store.seed("drones", drones);
  await store.seed("candidates", []);
  await store.seed("dispatches", []);
  Object.assign(store, {
    loadByIds: async (c: "drones" | "dispatches", ids: string[]) =>
      ((await store.load(c)) ?? []).filter((v) => ids.includes((v.doc as { id: string }).id)),
  });
  const posts = new Map([["p1", POST]]);
  const pictures = new Map<string, string[]>();
  const broken = new Set<string>();
  const put = store.put.bind(store) as (...a: unknown[]) => Promise<number>;
  Object.assign(store, {
    put: async (c: string, doc: { id: string }, rev: number | null) => {
      if (broken.has(doc.id)) throw new Error("disk full");
      return put(c, doc, rev);
    },
  });
  const events: LedgerRecord[] = [];
  setServerServices({
    backend: {
      kind: "postgres",
      capabilities: { revisions: true, sql: true },
      serverStorage: true,
      documents: async () => store as unknown as ServerDocumentStore,
      archiveCounts: async () => null,
    } satisfies StorageBackend,
    ledger: {
      ...nullLedgerRepo,
      append: async (r) => {
        events.push(r);
        return `ev-${events.length}`;
      },
    },
    verification: {
      ...nullVerificationRepo,
      postsForVerification: async (ids, urls) =>
        [...posts].flatMap(([id, text]) =>
          ids.includes(id) || urls.includes(`https://x/${id}`)
            ? [
                {
                  id,
                  text,
                  sourceName: "Outlet",
                  url: `https://x/${id}`,
                  imageText: pictures
                    .get(id)
                    ?.map((t) => ({ asset: "a", text: t, model: "m", at: AT })),
                },
              ]
            : [],
        ) as never,
    },
  });
  const load = async () => (await store.load("drones")) ?? [];
  return {
    posts,
    pictures,
    broken,
    kinds: (k: string) => events.filter((e) => e.action === k),
    add: (d: Drone) => store.put("drones", d, null),
    remove: (id: string) => store.remove("drones", id),
    verdict: async (id = "lancet-3") =>
      (await load()).find((v) => v.doc.id === id)!.doc.specs[0]!.claims[0]!.verification,
  };
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllEnvs();
  setServerServices(null);
});

describe("verdicts made again when the catalogue's names change", () => {
  it("takes a pass back when the post named a system added later, and gives it back when it goes", async () => {
    const env = await setup([entry("lancet-3", "Lancet-3", [figure()])]);
    await runServerVerification();
    expect((await env.verdict())?.state).toBe("verified");

    await env.add(entry("kubik", "Kubik"));
    // The hourly run judges a claim once: this is what the nightly look is for.
    await runServerVerification();
    expect((await env.verdict())?.state).toBe("verified");

    expect(await rejudgeCatalogue()).toMatchObject({ ran: true, checked: 1, lost: 1, gained: 0 });
    const held = await env.verdict();
    expect(held?.state).toBe("uncertain");
    const [event] = env.kinds("verdicts_rejudged");
    expect(event).toMatchObject({
      targetId: "catalogue",
      before: { verdicts: ["Lancet-3, range 40 km: verified"] },
      after: { lost: 1, gained: 0, other: 0, over: 0 },
    });
    expect(JSON.stringify(event!.after)).toContain("Lancet-3, range 40 km: uncertain (");

    await env.remove("kubik");
    expect(await rejudgeCatalogue()).toMatchObject({ lost: 0, gained: 1 });
    expect((await env.verdict())?.state).toBe("verified");
  });

  it("writes no verdict and no such row when the names give the same answer", async () => {
    const env = await setup([entry("lancet-3", "Lancet-3", [figure()])]);
    await runServerVerification();
    const before = await env.verdict();
    expect(await rejudgeCatalogue()).toMatchObject({ checked: 1, lost: 0, gained: 0 });
    // The same object content, its time included: nothing was rewritten.
    expect(await env.verdict()).toEqual(before);
    expect(env.kinds("verdicts_rejudged")).toEqual([]);
  });

  it("keeps the verdict of a figure whose post is gone", async () => {
    const env = await setup([entry("lancet-3", "Lancet-3", [figure()])]);
    await runServerVerification();
    await env.add(entry("kubik", "Kubik"));
    env.posts.clear();
    expect(await rejudgeCatalogue()).toMatchObject({ checked: 0, lost: 0 });
    expect((await env.verdict())?.state).toBe("verified");
  });

  it("keeps a pass whose quote the stored post no longer holds, and one judged on a pasted text", async () => {
    const env = await setup([entry("lancet-3", "Lancet-3", [figure()])]);
    await runServerVerification();
    env.posts.set("p1", "Lancet-3 was shown.");
    await env.add(entry("kubik", "Kubik"));
    expect(await rejudgeCatalogue()).toMatchObject({ lost: 0 });
    expect((await env.verdict())?.state).toBe("verified");

    // The paste was never archived; its address leads to an excerpt of the same report.
    const pasted = entry("lancet-3", "Lancet-3", [figure()]);
    const checked = verifyDrone(pasted, () => POST, [pasted], AT);
    const { sourceId: _none, ...claim } = checked.specs[0]!.claims[0]!;
    const other = await setup([
      entry("lancet-3", "Lancet-3", [{ ...claim, source: "Outlet · https://x/p1" }]),
    ]);
    other.posts.set("p1", "Lancet-3 was shown.");
    expect(await rejudgeCatalogue()).toMatchObject({ checked: 0, lost: 0 });
    expect((await other.verdict())?.state).toBe("verified");
  });

  it("judges a figure read in a picture, and not one the analyst entered", async () => {
    const env = await setup([
      entry("lancet-3", "Lancet-3", [
        figure(),
        figure({ id: "c2", sourceId: "p2" }),
        figure({ id: "c3", extractionEngine: "analyst" }),
      ]),
    ]);
    env.posts.set("p2", "");
    env.pictures.set("p2", [POST]);
    await runServerVerification();
    expect(await rejudgeCatalogue()).toMatchObject({ checked: 2 });
  });

  it("changes at most so many a night, and says how many are left", async () => {
    const n = REJUDGE_CAP + 2;
    const env = await setup(
      Array.from({ length: n }, (_, i) =>
        entry(`e${i}`, `Lancet-${100 + i}`, [figure({ id: `c${i}`, sourceId: `q${i}` })]),
      ),
    );
    for (let i = 0; i < n; i++)
      env.posts.set(`q${i}`, POST.replace("Lancet-3", `Lancet-${100 + i}`));
    await runServerVerification();
    await env.add(entry("kubik", "Kubik"));
    expect(await rejudgeCatalogue()).toMatchObject({ lost: REJUDGE_CAP, over: 2 });
    expect(env.kinds("verdicts_rejudged")[0]!.reason).toContain("2 more would change");
    expect(await rejudgeCatalogue()).toMatchObject({ lost: 2, over: 0 });
  });

  it("records the changes that landed when another write failed", async () => {
    const env = await setup([
      entry("lancet-3", "Lancet-3", [figure()]),
      entry("lancet-4", "Lancet-4", [figure({ sourceId: "p2" })]),
    ]);
    env.posts.set("p2", POST.replace("Lancet-3", "Lancet-4"));
    await runServerVerification();
    await env.add(entry("kubik", "Kubik"));
    env.broken.add("lancet-3");
    // The repository waits seconds between its retries.
    const waits = vi
      .spyOn(globalThis, "setTimeout")
      .mockImplementation(((go: () => void) => setImmediate(go)) as never);
    try {
      await expect(rejudgeCatalogue()).rejects.toThrow("write(s) failed");
    } finally {
      waits.mockRestore();
    }
    expect(env.kinds("verdicts_rejudged")).toMatchObject([
      { before: { verdicts: ["Lancet-4, range 40 km: verified"] }, after: { lost: 1 } },
    ]);
  });

  it("keeps the date of an answer that is the same, and calls no older verifier's verdict a change", () => {
    const d = entry("lancet-3", "Lancet-3", [figure()]);
    const kubik = entry("kubik", "Kubik");
    const first = verifyDrone(d, () => POST, [d, kubik], AT);
    const again = verifyDrone(first, () => "The range is 40 km.", [d, kubik], "2026-12-20");
    const [was, now] = [first, again].map((x) => x.specs[0]!.claims[0]!.verification!);
    expect(now!.decidedBy).not.toBe(was!.decidedBy);
    expect(now).toMatchObject({ state: "uncertain", at: AT });

    const passed = verifyDrone(d, () => POST, [d], AT);
    expect(verdictMoves(passed, first)).toHaveLength(1);
    const v = passed.specs[0]!.claims[0]!.verification!;
    const older = {
      ...passed,
      specs: [
        {
          ...passed.specs[0]!,
          claims: [
            { ...figure(), verification: { ...v, verifierVersion: "deterministic-1" as never } },
          ],
        },
      ],
    };
    expect(verdictMoves(older, first)).toEqual([]);
  });

  it("does nothing with the switch off", async () => {
    const env = await setup([entry("lancet-3", "Lancet-3", [figure()])]);
    await runServerVerification();
    await env.add(entry("kubik", "Kubik"));
    vi.stubEnv("VERDICT_REJUDGE", "off");
    expect(await rejudgeCatalogue()).toMatchObject({ ran: false, reason: "switched off" });
    expect((await env.verdict())?.state).toBe("verified");
  });
});
