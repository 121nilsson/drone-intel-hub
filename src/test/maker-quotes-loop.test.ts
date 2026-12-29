// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { factKeys, without, withoutFacts } from "@/entities/drone/intake-record";
import { addCitation, withoutCitations } from "@/entities/drone/link-citations";
import { withFoundQuote, withoutFoundQuote } from "@/entities/drone/maker-quote-marks";
import type { Drone, LinkCitation, OrganizationLink } from "@/entities/drone/types";
import { buildLinkGraph } from "@/entities/link-graph/build";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { BREAKER_CATEGORIES } from "@/shared/infra/identity/invariants.server";
import {
  MAKER_QUOTES_ACTOR,
  runMakerQuotes,
  undoMakerQuotes,
} from "@/shared/infra/identity/maker-quotes.server";
import { decisionWithdrawal } from "@/shared/infra/identity/withdraw-decision.server";
import { serverServices, setServerServices } from "@/shared/infra/server-services.server";
import { identityLoopSetup } from "./fixtures/identity-loop";

const NOW = new Date("2026-12-29T12:00:00Z");
const AT = NOW.toISOString();
const later = (days: number) => new Date(NOW.getTime() + days * 24 * 3_600_000);
const KEY = "manufacturer:saab";

const maker = (over: Partial<OrganizationLink> = {}): OrganizationLink => ({
  organizationId: "saab",
  name: "Saab",
  role: "manufacturer",
  evidence: "Saab is the maker.",
  ...over,
});

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "SE",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  organizationLinks: [maker()],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

const post = (
  id: string,
  outlet: string,
  text: string,
  over: Partial<VerificationPostRow> = {},
): VerificationPostRow => ({
  id,
  sourceName: outlet,
  url: `https://example.test/${id}`,
  text,
  contentHash: null,
  ...over,
});
const stored = (rows: VerificationPostRow[]) =>
  rows.map((r) => ({ id: r.id, text: r.text, status: "processed" }) as unknown as RawDispatch);

const POSTS = [
  post("p1", "Outlet A", "News. Saab's Gripen E landed in Brazil today. More follows."),
  post("p2", "Outlet B", "The Gripen E made by Saab was shown."),
  post("p3", "Outlet B", "Another Saab Gripen E."),
];

const linkOf = (d: Drone | undefined) => d!.organizationLinks![0]!;

beforeEach(() => vi.stubEnv("MAKER_QUOTES", "on"));
afterEach(() => {
  vi.unstubAllEnvs();
  setServerServices(undefined as never);
});

const setup = (drones: Drone[], rows = POSTS, name = "Gripen E") =>
  identityLoopSetup(drones, { at: AT, reports: { [name]: rows }, dispatches: stored(rows) });

describe("runMakerQuotes", () => {
  it("puts the post's own words behind the link and says so in the ledger", async () => {
    const s = await setup([drone("g", "Gripen E")]);
    const r = await runMakerQuotes({ now: NOW });
    expect(r).toMatchObject({ ran: true, read: 1, added: [`g/${KEY}`], waiting: 0 });
    const link = linkOf(await s.stored("g"));
    // The shortest sentence of the three posts.
    expect(link.citations).toEqual([
      {
        sourceId: "p3",
        source: "Outlet B · https://example.test/p3",
        quote: "Another Saab Gripen E.",
        auto: true,
        at: AT,
      },
    ]);
    expect(link.evidence).toBe("Saab is the maker.");
    expect(s.events).toHaveLength(1);
    expect(s.events[0]).toMatchObject({
      action: "maker_quote_added",
      actor: MAKER_QUOTES_ACTOR,
      targetId: `g/${KEY}`,
      reversible: true,
    });
  });

  it("turns the line on the Links page solid, and says a rule found the quote", async () => {
    const s = await setup([drone("g", "Gripen E")]);
    const line = async () =>
      [...buildLinkGraph(await s.all(), []).edges.values()].find((e) => e.kind === "made_by")!;
    expect((await line()).basis).toBe("recorded");
    await runMakerQuotes({ now: NOW });
    expect(await line()).toMatchObject({ basis: "quoted" });
    expect((await line()).reports.filter((r) => r.found)).toHaveLength(1);
  });

  it("changes nothing when switched off", async () => {
    vi.stubEnv("MAKER_QUOTES", "off");
    const s = await setup([drone("g", "Gripen E")]);
    expect(await runMakerQuotes({ now: NOW })).toMatchObject({ ran: false });
    expect(linkOf(await s.stored("g")).citations).toBeUndefined();
    expect(s.events).toEqual([]);
  });

  it("starts at one link a run", async () => {
    const names = ["Gripen A", "Gripen B", "Gripen C"];
    await identityLoopSetup(
      names.map((n) => drone(n, n)),
      { at: AT, reports: Object.fromEntries(names.map((n) => [n, [post(n, "A", `Saab ${n}.`)]])) },
    );
    expect((await runMakerQuotes({ now: NOW })).added).toHaveLength(1);
  });

  it("leaves alone a link with a quote, an operator, and a post aimed at an AI reader", async () => {
    const quoted = maker({ citations: [{ sourceId: "x", quote: "Saab builds it.", at: AT }] });
    const s = await setup(
      [
        drone("a", "Gripen E", { organizationLinks: [quoted] }),
        drone("b", "Gripen F", { organizationLinks: [maker({ role: "operator" })] }),
      ],
      POSTS,
    );
    expect(await runMakerQuotes({ now: NOW })).toMatchObject({ read: 0, added: [] });
    expect(linkOf(await s.stored("a"))).toEqual(quoted);

    await setup([drone("g", "Gripen E")], [{ ...POSTS[0]!, injectionSuspect: true }]);
    expect((await runMakerQuotes({ now: NOW })).added).toEqual([]);
    await setup(
      [drone("g", "Gripen E")],
      [{ ...POSTS[0]!, injectionSuspect: true, injectionCleared: true }],
    );
    expect((await runMakerQuotes({ now: NOW })).added).toHaveLength(1);
  });

  it("reads for a link no post speaks for again only after 30 days", async () => {
    const s = await setup([drone("g", "Gripen E")], [post("p", "A", "Gripen E met Saab.")]);
    expect(await runMakerQuotes({ now: NOW })).toMatchObject({ read: 1, added: [] });
    expect((await runMakerQuotes({ now: later(29) })).read).toBe(0);
    s.setReports({ "Gripen E": POSTS });
    expect((await runMakerQuotes({ now: later(31) })).added).toHaveLength(1);
  });

  it("gives a merged pair's link one set of quotes, under the names of both", async () => {
    const s = await identityLoopSetup(
      [
        drone("g", "Gripen E"),
        drone("h", "Sting Seven", { mergedInto: "g", organizationLinks: [maker()] }),
      ],
      { at: AT, reports: { "Sting Seven": [post("p", "A", "Saab Sting Seven.")] } },
    );
    expect((await runMakerQuotes({ now: NOW, maxApply: 9 })).added).toHaveLength(1);
    expect((await s.all()).filter((d) => linkOf(d).citations)).toHaveLength(1);
  });
});

/** A document as it is stored after somebody else changed it. */
async function rewrite(
  s: Awaited<ReturnType<typeof setup>>,
  c: "drones" | "dispatches",
  doc: object,
) {
  const { id } = doc as { id: string };
  const row = (await s.store.load(c))!.find((r) => (r.doc as { id: string }).id === id)!;
  await s.store.put(c, doc as never, row.rev);
}

describe("taking found quotes back", () => {
  it("takes one back when its post no longer says it, and looks for another", async () => {
    const s = await setup([drone("g", "Gripen E")]);
    await runMakerQuotes({ now: NOW });
    expect((await runMakerQuotes({ now: later(1) })).withdrawn).toEqual([]);

    await rewrite(s, "dispatches", { id: "p3", text: "Rewritten.", status: "processed" });
    s.setReports({ "Gripen E": POSTS.slice(0, 2) });
    expect((await runMakerQuotes({ now: later(2) })).withdrawn).toEqual([`g/${KEY}`]);
    const link = linkOf(await s.stored("g"));
    expect(link.citations).toBeUndefined();
    expect(link.quotesAuto).toMatchObject({ revokedReason: "its post no longer says it" });
    expect(s.events.at(-1)).toMatchObject({ action: "maker_quote_withdrawn", actorKind: "system" });
    expect((await runMakerQuotes({ now: later(2.1) })).added).toEqual([`g/${KEY}`]);
    expect(linkOf(await s.stored("g")).citations![0]!.sourceId).toBe("p2");
  });

  it("takes one back when its post is set aside or aimed at an AI reader", async () => {
    for (const change of [
      { status: "irrelevant" },
      { status: "processed", injectionSuspect: { at: AT } },
    ]) {
      const s = await setup([drone("g", "Gripen E")]);
      await runMakerQuotes({ now: NOW });
      await rewrite(s, "dispatches", { id: "p3", text: POSTS[2]!.text, ...change });
      expect((await runMakerQuotes({ now: later(1) })).withdrawn).toEqual([`g/${KEY}`]);
    }
  });

  it("asks the rule again under the names of today", async () => {
    const s = await setup([drone("g", "Gripen E")]);
    await runMakerQuotes({ now: NOW });
    const d = (await s.stored("g"))!;
    await rewrite(s, "drones", { ...d, name: "Sting Seven" });
    expect((await runMakerQuotes({ now: later(1) })).withdrawn).toEqual([`g/${KEY}`]);
  });

  it("lets the owner take them back for good", async () => {
    const s = await setup([drone("g", "Gripen E")]);
    await runMakerQuotes({ now: NOW });
    expect(await undoMakerQuotes(`g/${KEY}`)).toEqual({ withdrawn: true, reason: "taken back" });
    expect(linkOf(await s.stored("g")).citations).toBeUndefined();
    expect(s.events.at(-1)).toMatchObject({
      action: "maker_quote_withdrawn",
      actorKind: "analyst",
      targetId: `g/${KEY}`,
    });
    expect((await runMakerQuotes({ now: later(400) })).read).toBe(0);
    expect(await undoMakerQuotes(`g/${KEY}`)).toMatchObject({ withdrawn: false });
    expect(await undoMakerQuotes("gone/manufacturer:saab")).toMatchObject({ withdrawn: false });
  });

  it("keeps the owner's word when the quote or the link has gone, and when the link is back", async () => {
    const s = await setup([drone("g", "Gripen E")]);
    await runMakerQuotes({ now: NOW });
    const d = (await s.stored("g"))!;
    await rewrite(s, "drones", { ...d, organizationLinks: [] });
    expect(await undoMakerQuotes(`g/${KEY}`)).toMatchObject({ withdrawn: true });
    expect(s.events.at(-1)).toMatchObject({
      action: "maker_quote_withdrawn",
      targetId: `g/${KEY}`,
    });
    await rewrite(s, "drones", { ...(await s.stored("g"))!, organizationLinks: [maker()] });
    expect((await runMakerQuotes({ now: later(40) })).read).toBe(0);
  });

  it("takes the quote of a merged entry back too, once the owner refused one", async () => {
    const s = await setup([drone("g", "Gripen E"), drone("h", "Gripen E")]);
    await runMakerQuotes({ now: NOW, maxApply: 5 });
    expect(linkOf(await s.stored("h")).citations).toHaveLength(1);
    await rewrite(s, "drones", { ...(await s.stored("h"))!, mergedInto: "g" });
    await undoMakerQuotes(`g/${KEY}`);
    expect((await runMakerQuotes({ now: later(1) })).withdrawn).toEqual([`h/${KEY}`]);
    expect((await runMakerQuotes({ now: later(2) })).read).toBe(0);
  });

  it("reads for nobody the Links page does not draw", async () => {
    for (const name of ["Unknown", "Saab, Boeing", "Sweden"]) {
      await setup([drone("g", "Gripen E", { organizationLinks: [maker({ name })] })]);
      expect(await runMakerQuotes({ now: NOW })).toMatchObject({ read: 0, waiting: 0 });
    }
  });

  it("is something the nightly breaker can take back", async () => {
    const s = await setup([drone("g", "Gripen E")]);
    await runMakerQuotes({ now: NOW });
    const ref = BREAKER_CATEGORIES.find((c) => c.name === "maker_quotes")!.refOf(`g/${KEY}`)!;
    const documents = await serverServices().backend.documents();
    const rows = new Map((await documents.load("drones"))!.map((r) => [r.doc.id, r]));
    const { withdraw } = decisionWithdrawal(documents, rows, AT, "identity:invariants");
    expect(await withdraw(ref, "breaker")).toBe(true);
    expect(linkOf(await s.stored("g")).citations).toBeUndefined();
    expect(await withdraw(ref, "breaker")).toBe(false);
  });

  it("leaves what a reading said as it was", () => {
    const reading: LinkCitation[] = [
      { sourceId: "p1", reasoning: "The post is on Saab.", at: "a" },
      { sourceId: "p9", reasoning: "Same.", at: "b" },
    ];
    const d = drone("g", "Gripen E", { organizationLinks: [maker({ citations: reading })] });
    const found = { sourceId: "p1", quote: "Saab's Gripen E." };
    const given = withFoundQuote(d, KEY, found, AT)!;
    expect(linkOf(given).citations![0]).toMatchObject({ quote: found.quote, auto: true });
    expect(linkOf(withoutFoundQuote(given, KEY, "why", AT)).citations).toEqual(reading);

    const full = Array.from({ length: 6 }, (_, i) => ({ ...reading[0]!, sourceId: `q${i}` }));
    const crowded = drone("g", "Gripen E", { organizationLinks: [maker({ citations: full })] });
    expect(withFoundQuote(crowded, KEY, found, AT)).toBeUndefined();
  });
});

describe("a found quote and the readings of its post", () => {
  const found: LinkCitation = { sourceId: "p1", quote: "Saab's Gripen E.", auto: true, at: "a" };
  const entry = (citations: LinkCitation[]) =>
    drone("g", "Gripen E", { organizationLinks: [maker({ citations })] });

  it("stays when the post is read again, without what the old reading said", () => {
    const mine = (c: LinkCitation) => c.sourceId === "p1";
    const d = entry([found]);
    expect(withoutCitations(d, mine)).toBe(d);
    const both = entry([{ ...found, reasoning: "The model's reason." }]);
    expect(linkOf(withoutCitations(both, mine)).citations).toEqual([found]);
    const read = entry([{ sourceId: "p1", quote: "Saab builds it.", at: "a" }]);
    expect(linkOf(withoutCitations(read, mine)).citations).toBeUndefined();
  });

  it("stays, with its mark, when a report of the same post is filed and taken back", () => {
    const before = entry([found]);
    const reading: LinkCitation = { sourceId: "p1", quote: "Saab builds it.", at: "b" };
    const after = entry(addCitation([found], reading));
    const added = without(factKeys(after), factKeys(before));
    expect(linkOf(withoutFacts(after, added)).citations).toEqual([found]);
    // Found in the post of a report filed before it, whose undo takes only what the report said.
    const noted = entry([{ sourceId: "p1", reasoning: "Why.", at: "a" }]);
    const facts = without(factKeys(noted), factKeys(entry([])));
    const upgraded = withFoundQuote(noted, KEY, { sourceId: "p1", quote: "Saab's Gripen E." }, AT)!;
    expect(linkOf(withoutFacts(upgraded, facts)).citations).toEqual([found]);
  });
});

it("is a scheduled job behind its switch", () => {
  expect(SCHEDULED_TASKS.find((t) => t.name === MAKER_QUOTES_ACTOR)?.switch).toBe("maker_quotes");
});
