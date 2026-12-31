import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import type { Drone } from "@/entities/drone/types";
import { DocumentConflictError, type DocumentStore } from "@/shared/contracts/store";
import type { AutonomyEventInput } from "@/shared/infra/autonomy/ledger.server";
import {
  dateStoredPages,
  MAX_TRIES,
  PAGES_PER_RUN,
  undoPageDates,
} from "@/shared/infra/ingest/page-dates.server";
import type { PageDate } from "@/shared/infra/sources/page-date";
import {
  LocalDispatchRepository,
  LocalDroneRepository,
} from "@/shared/infra/storage/local-repository";

/** The loop that dates stored web pages, on real repositories over a store in memory. */
const state = vi.hoisted(() => ({
  docs: new Map<string, { doc: { id: string }; rev: number }>(),
  events: [] as Record<string, unknown>[],
  failing: new Set<string>(),
}));
const store = {
  // Pages are older than the window the cache opens with; the catalogue is loaded whole.
  load: async (c: string) =>
    c === "drones" ? [...state.docs.values()].filter((x) => x.doc.id.startsWith("d-")) : [],
  loadByIds: async (_c: string, ids: string[]) => ids.flatMap((id) => state.docs.get(id) ?? []),
  seed: async () => undefined,
  remove: async () => undefined,
  put: async (c: "drones", doc: { id: string }, rev: number) => {
    if (state.failing.has(doc.id) || (state.docs.get(doc.id)?.rev ?? rev) !== rev)
      throw new DocumentConflictError(c, doc.id);
    state.docs.set(doc.id, { doc, rev: rev + 1 });
    return rev + 1;
  },
} as unknown as DocumentStore;

vi.mock("@/shared/infra/autonomy/ledger.server", () => ({
  recordAutonomyEvent: async (e: Record<string, unknown>) => void state.events.push(e),
}));
vi.mock("@/shared/infra/server-services.server", () => ({
  serverServices: () => ({
    ledger: {
      page: async ({ target }: { target: string }) => ({
        events: state.events.filter(
          (e) => e["action"] === "pages_dated" && e["targetId"] === target,
        ),
      }),
    },
    backend: { documents: async () => store },
  }),
}));

const AT = "2026-12-31T00:00:00.000Z";
const TEXT =
  "The company showed its new drone to officers at the fair and answered their questions.\n" +
  "It was built by a team of twelve engineers who had worked together on two earlier aircraft.";
const date = (value: string): PageDate => ({ value, field: "datePublished", original: value });

const put = (doc: { id: string }) => void state.docs.set(doc.id, { doc, rev: 1 });
const page = (id: string, over: Partial<RawDispatch> = {}) => {
  const doc: RawDispatch = {
    id,
    sourceId: id.split("|")[0]!,
    sourceName: "Outlet",
    externalId: id.split("|")[1]!,
    url: id.split("|web:")[1] ?? "https://example.com/x",
    text: TEXT,
    createdAt: "2026-12-29T10:00:00.000Z",
    status: "processed",
    ...over,
  };
  put(doc);
};
const drone = (id: string, claims: { sourceId: string; publishedAt?: string }[]) =>
  put({
    id,
    name: id,
    aliases: [],
    operators: [],
    components: [],
    rf: [],
    specs: [
      {
        key: "range",
        label: "Range",
        value: "50",
        unit: "km",
        claims: claims.map((c, i) => ({
          id: `${id}-${i}`,
          value: "50",
          source: "Outlet",
          date: "2026-12-29",
          confidence: 0.9,
          ...c,
        })),
      },
    ],
  } as unknown as Drone);

const stored = <T>(id: string) => state.docs.get(id)!.doc as unknown as T;
const claimDates = (id: string) =>
  stored<Drone>(id).specs[0]!.claims.map((c) => c.publishedAt ?? null);

const P1 = "outlet|web:https://example.com/1";
const P2 = "outlet|web:https://example.com/2";

type Answer = { text: string; published?: PageDate } | null | undefined;
async function run(answer: (url: string) => Answer | Promise<Answer>, now = AT) {
  const drones = new LocalDroneRepository();
  const dispatches = new LocalDispatchRepository();
  await Promise.all([drones.attach(store), dispatches.attach(store)]);
  const asked: string[][] = [];
  const read = vi.fn(async (url: string) => answer(url));
  const n = await dateStoredPages({
    dispatches,
    drones,
    sources: [{ id: "outlet" }],
    verification: {
      pageDates: async (ids) => {
        asked.push([...ids]);
        return ids.flatMap((id) => {
          const d = state.docs.get(id)?.doc as unknown as RawDispatch | undefined;
          return d ? [{ id, publishedAt: d.publishedAt ?? null, asked: !!d.pageDate }] : [];
        });
      },
    },
    page: read,
    record: async (e: AutonomyEventInput) =>
      void state.events.push(e as unknown as Record<string, unknown>),
    now,
  });
  await Promise.all([drones.flush(), dispatches.flush()]);
  return { n, asked, read };
}

beforeEach(() => {
  state.docs.clear();
  state.events.length = 0;
  state.failing.clear();
});
afterEach(() => void vi.unstubAllEnvs());

describe("dating stored web pages", () => {
  it("dates the page and every claim read from it, and says so in the ledger", async () => {
    page(P1);
    drone("d-a", [{ sourceId: P1 }, { sourceId: "tg|1" }]);
    drone("d-b", [{ sourceId: P1 }]);
    expect((await run(() => ({ text: TEXT, published: date("2022-09-08") }))).n).toBe(1);
    expect(stored<RawDispatch>(P1)).toMatchObject({
      publishedAt: "2022-09-08",
      pageDate: { at: AT, found: "date", field: "datePublished" },
    });
    expect(claimDates("d-a")).toEqual(["2022-09-08", null]);
    expect(claimDates("d-b")).toEqual(["2022-09-08"]);
    expect(state.events).toMatchObject([
      {
        action: "pages_dated",
        targetId: `pages:${AT}`,
        before: { posts: [{ id: P1, date: null }] },
        after: { posts: [{ id: P1, date: "2022-09-08" }], entries: 2 },
        reversible: true,
      },
    ]);
  });

  it("does nothing with the switch off", async () => {
    vi.stubEnv("PAGE_DATES", "off");
    page(P1);
    drone("d-a", [{ sourceId: P1 }]);
    const { n, asked, read } = await run(() => ({ text: TEXT, published: date("2022-09-08") }));
    expect([n, asked.length, read.mock.calls.length]).toEqual([0, 0, 0]);
    expect(claimDates("d-a")).toEqual([null]);
  });

  it("asks only for pages of followed sources that an undated claim was read from", async () => {
    drone("d-a", [
      { sourceId: P1 },
      { sourceId: P2, publishedAt: "2026-01-01" },
      { sourceId: "gap-x-com|web:https://x.com/1" },
      { sourceId: "tg|tg:chan/1" },
    ]);
    expect((await run(() => null)).asked).toEqual([[P1]]);
  });

  it.each([
    ["states none", { text: TEXT }],
    ["states a day after the page was stored", { text: TEXT, published: date("2026-12-31") }],
    ["holds another story now", { text: "Subscribe to read.", published: date("2022-09-08") }],
    ["holds no article", null],
  ])("leaves a page that %s without a date, and asks it once", async (_why, answer) => {
    page(P1);
    drone("d-a", [{ sourceId: P1 }]);
    expect((await run(() => answer)).n).toBe(0);
    expect(stored<RawDispatch>(P1)).toMatchObject({ pageDate: { found: "none" } });
    expect(stored<RawDispatch>(P1).publishedAt).toBeUndefined();
    expect(claimDates("d-a")).toEqual([null]);
    expect(state.events).toEqual([]);
    expect((await run(() => answer)).read).not.toHaveBeenCalled();
  });

  it("asks a page it could not reach again, a few times", async () => {
    page(P1);
    drone("d-a", [{ sourceId: P1 }]);
    for (let i = 1; i < MAX_TRIES; i++) {
      await run(() => undefined);
      expect(stored<RawDispatch>(P1)).toMatchObject({ pageDateTries: i });
      expect(stored<RawDispatch>(P1).pageDate).toBeUndefined();
    }
    await run(() => undefined);
    expect(stored<RawDispatch>(P1)).toMatchObject({ pageDate: { found: "none" } });
  });

  it("asks one page of a host at a time", async () => {
    page(P1);
    page(P2);
    drone("d-a", [{ sourceId: P1 }, { sourceId: P2 }]);
    let open = 0;
    let most = 0;
    await run(async () => {
      most = Math.max(most, ++open);
      await new Promise((r) => setTimeout(r, 5));
      open--;
      return null;
    });
    expect(most).toBe(1);
  });

  it("asks no page after its time is up, and leaves the rest for the next run", async () => {
    page(P1);
    page(P2);
    drone("d-a", [{ sourceId: P1 }, { sourceId: P2 }]);
    const clock = vi.spyOn(Date, "now");
    const { read } = await run(() => {
      clock.mockReturnValue(Number.MAX_SAFE_INTEGER);
      return null;
    });
    clock.mockRestore();
    expect(read).toHaveBeenCalledTimes(1);
    expect([P1, P2].filter((id) => !stored<RawDispatch>(id).pageDate)).toHaveLength(1);
  });

  it("dates the entry another writer stored meanwhile, and keeps what that one wrote", async () => {
    page(P1);
    drone("d-a", [{ sourceId: P1 }]);
    await run(() => {
      const now = state.docs.get("d-a")!;
      state.docs.set("d-a", { doc: { ...now.doc, name: "Renamed" } as never, rev: now.rev + 1 });
      return { text: TEXT, published: date("2022-09-08") };
    });
    expect(stored<Drone>("d-a").name).toBe("Renamed");
    expect(claimDates("d-a")).toEqual(["2022-09-08"]);
  });

  it("gives a page's date to a claim it did not reach the first time", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    page(P1);
    drone("d-a", [{ sourceId: P1 }]);
    state.failing.add("d-a");
    await run(() => ({ text: TEXT, published: date("2022-09-08") }));
    expect(claimDates("d-a")).toEqual([null]);
    expect(state.events[0]).toMatchObject({ after: { entries: 0, failed: 1 } });
    // Failing again is no news.
    await run(() => null, "2026-12-30T23:15:00.000Z");
    expect(state.events).toHaveLength(1);
    state.failing.clear();
    const { read } = await run(() => null, "2026-12-31T00:15:00.000Z");
    expect(read).not.toHaveBeenCalled();
    expect(claimDates("d-a")).toEqual(["2022-09-08"]);
    expect(state.events[1]).toMatchObject({
      before: { posts: [] },
      after: { posts: [], late: [{ id: P1, date: "2022-09-08" }], entries: 1 },
      reversible: false,
    });
    // The run that dated the page takes the late date back too.
    expect(await undoPageDates(String(state.events[1]!["targetId"]))).toMatchObject({
      withdrawn: false,
    });
    expect(await undoPageDates(String(state.events[0]!["targetId"]))).toMatchObject({
      withdrawn: true,
    });
    expect(claimDates("d-a")).toEqual([null]);
  });

  it("neither dates claims nor tells of a page whose date was not stored", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    page(P1);
    drone("d-a", [{ sourceId: P1 }]);
    state.failing.add(P1);
    expect((await run(() => ({ text: TEXT, published: date("2022-09-08") }))).n).toBe(0);
    expect(claimDates("d-a")).toEqual([null]);
    expect(state.events).toEqual([]);
  });

  it("asks at most its cap in one run", async () => {
    const ids = Array.from(
      { length: PAGES_PER_RUN + 5 },
      (_, i) => `outlet|web:https://h${i}.example.com/a`,
    );
    for (const id of ids) page(id);
    drone(
      "d-a",
      ids.map((sourceId) => ({ sourceId })),
    );
    expect((await run(() => ({ text: TEXT, published: date("2022-09-08") }))).n).toBe(
      PAGES_PER_RUN,
    );
  });
});

describe("taking a run back", () => {
  const RUN = `pages:${AT}`;
  const dated = async () => {
    page(P1);
    page(P2, { publishedAt: "2026-01-01" });
    drone("d-a", [{ sourceId: P1 }, { sourceId: P2, publishedAt: "2026-01-01" }]);
    await run(() => ({ text: TEXT, published: date("2022-09-08") }));
  };

  it("takes the run's dates off the page and its claims, and does not ask again", async () => {
    await dated();
    expect(await undoPageDates(RUN)).toMatchObject({ withdrawn: true });
    expect(stored<RawDispatch>(P1)).toMatchObject({ pageDate: { found: "undone" } });
    expect(stored<RawDispatch>(P1).publishedAt).toBeUndefined();
    expect(claimDates("d-a")).toEqual([null, "2026-01-01"]);
    expect(state.events.at(-1)).toMatchObject({
      action: "page_dates_withdrawn",
      targetId: RUN,
      actorKind: "analyst",
      before: { posts: [{ id: P1, date: "2022-09-08" }] },
    });
    expect((await run(() => null)).read).not.toHaveBeenCalled();
  });

  it("records nothing when it could not write, and finishes when asked again", async () => {
    await dated();
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const id of ["d-a", P1]) {
      state.failing.add(id);
      expect(await undoPageDates(RUN)).toMatchObject({ withdrawn: false });
      expect(state.events).toHaveLength(1);
      state.failing.clear();
    }
    expect(await undoPageDates(RUN)).toMatchObject({ withdrawn: true });
    expect(claimDates("d-a")).toEqual([null, "2026-01-01"]);
    expect(stored<RawDispatch>(P1).publishedAt).toBeUndefined();
  });

  it("leaves a date the run did not give", async () => {
    await dated();
    drone("d-a", [{ sourceId: P1, publishedAt: "2023-03-03" }, { sourceId: P1 }]);
    page(P1, { publishedAt: "2023-03-03" });
    expect(await undoPageDates(RUN)).toMatchObject({ withdrawn: false });
    expect(claimDates("d-a")).toEqual(["2023-03-03", null]);
    expect(stored<RawDispatch>(P1).publishedAt).toBe("2023-03-03");
    expect(state.events).toHaveLength(1);
  });

  it("does nothing for a run that is not there or already taken back", async () => {
    expect(await undoPageDates(RUN)).toMatchObject({ withdrawn: false });
    await dated();
    state.events[0]!["reversedBy"] = "someone";
    expect(await undoPageDates(RUN)).toMatchObject({ withdrawn: false });
    expect(claimDates("d-a")).toEqual(["2022-09-08", "2026-01-01"]);
  });
});
