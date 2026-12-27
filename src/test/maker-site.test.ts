import { describe, expect, it, vi } from "vitest";
import { setHostCheck } from "@/shared/infra/sources/safe-fetch.server";
import type { GapTarget } from "@/entities/drone/collection-gaps";
import {
  makerNames,
  makerQuestions,
  makerSite,
  onMakerSite,
  type MakerItem,
} from "@/entities/drone/maker-site";
import type { Drone } from "@/entities/drone/types";
import { askMakersFirst } from "@/shared/infra/sources/maker-sites.server";
import { findMakers, makersQuery } from "@/shared/infra/evaluation/wikidata.server";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const DAY = 86_400_000;

const entry = (id: string, name: string, over: Partial<Drone> = {}): Drone =>
  ({
    id,
    name,
    aliases: [],
    origin: "US",
    manufacturer: "Acme Systems",
    specs: [],
    ...over,
  }) as Drone;

const figure = (droneId: string, name: string): GapTarget => ({
  kind: "missing_figure",
  droneId,
  name,
  query: `${name} Acme Systems range km`,
  reason: "in the news",
  key: `figure:${droneId}:range`,
  figure: "range",
});

const item = (over: Partial<MakerItem> = {}): MakerItem => ({
  id: "Q1",
  name: "Acme Systems",
  sites: ["https://www.acme.example.com/en/"],
  countries: ["US"],
  about: ["business", "American drone manufacturer"],
  ...over,
});
const asked = { names: ["Acme Systems"], origins: ["US"] };

describe("the names a maker is looked up under", () => {
  it("takes the brackets and the legal form off, and tries what the brackets hold", () => {
    expect(makerNames("Israel Aerospace Industries (IAI)")).toEqual([
      "Israel Aerospace Industries (IAI)",
      "Israel Aerospace Industries",
      "IAI",
    ]);
    expect(makerNames("AeroVironment, Inc.")).toEqual(["AeroVironment, Inc.", "AeroVironment"]);
    expect(makerNames("Концерн «Калашников»")).toEqual(["Концерн Калашников"]);
  });

  it("is quick on a name made to be slow", () => {
    const t = performance.now();
    makerNames("(".repeat(20_000) + " ".repeat(20_000) + "«".repeat(20_000));
    makerNames(",".repeat(100_000));
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe("the maker's address", () => {
  it("is the one site of an item in the system's country and about such things", () => {
    expect(makerSite(asked, [item()])).toEqual({ host: "acme.example.com", item: "Q1" });
  });

  it("is not taken from a company in another country, or about something else", () => {
    expect(makerSite(asked, [item({ countries: ["NO"] })])).toBeUndefined();
    expect(makerSite(asked, [item({ about: ["municipality", "town in Norway"] })])).toBeUndefined();
    expect(makerSite(asked, [item({ about: ["operator of wind farms"] })])).toBeUndefined();
    expect(makerSite(asked, [item({ name: "Acme" })])).toBeUndefined();
  });

  it("is none when two are left, and one when the other is its subdomain", () => {
    const other = (site: string) => item({ id: "Q2", sites: [site] });
    expect(makerSite(asked, [item(), other("https://acme.example.com./")])?.item).toBe("Q1");
    expect(makerSite(asked, [item(), other("https://acme.example.org")])).toBeUndefined();
    expect(makerSite(asked, [other("https://uk.acme.example.com"), item()])?.host).toBe(
      "acme.example.com",
    );
  });

  it("is never a host many share, a private name or something that is no host", () => {
    for (const site of [
      "https://www.defense.gouv.fr/dga",
      "https://www.afrl.af.mil/",
      "https://facebook.com/acme",
      "http://localhost/",
      "http://10.0.0.1/",
      "https://www.facebook.com./acme",
      "https://localhost./",
      "https://www.co.uk/",
      "ftp://acme.example.com/",
      "not a url",
    ])
      expect(makerSite(asked, [item({ sites: [site] })]), site).toBeUndefined();
    expect(
      makerSite(asked, [item({ sites: ["https://acme.wordpress.com"] })], (h) =>
        h.endsWith("wordpress.com"),
      ),
    ).toBeUndefined();
  });
});

describe("which entries are asked for on it", () => {
  const ask = (view: Drone[], memory = new Map<string, { lastAt: number; barren: number }>()) =>
    makerQuestions([figure("a", "Alpha")], view, memory, NOW);

  it("asks with the entry's own origin", () => {
    expect(ask([entry("a", "Alpha")])).toMatchObject([
      { names: ["Acme Systems"], origins: ["US"] },
    ]);
    // The Russian torpedo filed under Boeing: its own origin is what the address must match.
    expect(ask([entry("a", "Alpha", { origin: "RU" }), entry("b", "Beta")])[0]?.origins).toEqual([
      "RU",
    ]);
  });

  it("lets the maker's other systems say where it is when the entry does not", () => {
    expect(ask([entry("a", "Alpha", { origin: "??" }), entry("b", "Beta")])[0]?.origins).toEqual([
      "US",
    ]);
    expect(ask([entry("a", "Alpha", { origin: "??" })])).toEqual([]);
  });

  it("does not let an origin read from the maker vouch for the maker", () => {
    const filled = entry("a", "Alpha", {
      originAuto: {
        at: "",
        previous: "??",
        origin: "US",
        reports: 0,
        sources: [],
        basis: { manufacturer: "Acme Systems", systems: [], of: 3 },
      },
    });
    expect(ask([filled])).toEqual([]);
  });

  it("skips no maker, a bucket of them, another kind of search and a site searched lately", () => {
    expect(ask([entry("a", "Alpha", { manufacturer: "Unknown" })])).toEqual([]);
    expect(ask([entry("a", "Alpha", { manufacturer: "Acme and Boeing" })])).toEqual([]);
    expect(
      makerQuestions(
        [{ ...figure("a", "Alpha"), kind: "missing_propulsion" }],
        [entry("a", "Alpha")],
        new Map(),
        NOW,
      ),
    ).toEqual([]);
    const at = (days: number) => new Map([["site:a", { lastAt: NOW - days * DAY, barren: 0 }]]);
    expect(ask([entry("a", "Alpha")], at(59))).toEqual([]);
    expect(ask([entry("a", "Alpha")], at(61))).toHaveLength(1);
  });
});

describe("a run's targets", () => {
  const ctx = {
    view: [entry("a", "Alpha: X"), entry("b", "Beta", { manufacturer: "Nobody Ltd" })],
    memory: new Map(),
    now: NOW,
    refused: () => false,
  };
  const targets = [figure("a", "Alpha: X"), figure("b", "Beta")];

  it("go to the maker's site where there is one, under a key of their own", async () => {
    const out = await askMakersFirst(targets, { ...ctx, lookup: async () => [item()] });
    expect(out[0]).toMatchObject({
      query: "site:acme.example.com Alpha X",
      key: "site:a",
      site: "acme.example.com",
      siteItem: "Q1",
      figure: "range",
    });
    expect(out[1]).toBe(targets[1]);
  });

  it("are searched as before when Wikidata does not answer", async () => {
    const out = await askMakersFirst(targets, {
      ...ctx,
      lookup: async () => {
        throw new Error("429");
      },
    });
    expect(out).toEqual(targets);
  });

  it("send nothing but the address and the name's words", () => {
    const t = onMakerSite(figure("a", 'Alpha" OR site:evil.example'), {
      host: "acme.example.com",
      item: "Q1",
    });
    expect(t.query).toBe("site:acme.example.com Alpha OR site evil example");
  });
});

describe("the question to Wikidata", () => {
  it("cannot be ended by a name", () => {
    expect(makersQuery(['A" } DROP'])).toContain('"A\\" } DROP"@en');
  });

  it("reads each fact of an item into its place", async () => {
    vi.stubEnv("WIKIDATA_USER_AGENT", "test");
    setHostCheck(async () => true);
    const row = (kind: string, value: string) => ({
      item: { value: "http://www.wikidata.org/entity/Q1" },
      name: { value: "Acme Systems" },
      kind: { value: kind },
      value: { value },
    });
    let sent = "";
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      sent = new URLSearchParams(String(init.body)).get("query")!;
      return Response.json({
        results: {
          bindings: [
            row("site", "https://www.acme.example.com/en/"),
            row("country", "US"),
            row("about", "business"),
            row("about", "American drone manufacturer"),
          ],
        },
      });
    });
    try {
      expect(await findMakers(["Acme Systems"])).toEqual([item()]);
      for (const fact of [
        "wdt:P856 ?value",
        "wdt:P17/wdt:P297 ?value",
        "schema:description ?value",
      ])
        expect(sent).toContain(fact);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      setHostCheck(null);
    }
  });

  it("asks nothing without names", async () => {
    expect(await findMakers([])).toEqual([]);
  });
});
