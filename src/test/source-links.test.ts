import { afterEach, describe, expect, it, vi } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  MAX_LINK_KEYS,
  blockedCitations,
  byWorth,
  fetchTestFailure,
  findCandidates,
  linkKeys,
  onePerSite,
  sameKeyOrSite,
} from "@/entities/source/discovery";
import type { MonitoredSource } from "@/entities/source/types";
import { extractArticle } from "@/shared/infra/article.server";
import { fetchOne } from "@/shared/infra/sources/fetch-posts";
import { topicCounter } from "@/shared/infra/sources/source-discovery.server";
import type { Drone } from "@/entities/drone/types";

/**
 * A page's links stand in its markup, and stored text has none: source discovery had no candidate on
 * any night until the collector kept them apart (`RawDispatch.linksTo`).
 */

afterEach(() => vi.unstubAllGlobals());

const page = "https://news.example.net/story";

describe("linkKeys", () => {
  it("gives hosts and channels, each once, without the page's own site", () => {
    expect(
      linkKeys(
        [
          "https://www.maker.example.org/drones/x1?utm=1",
          "http://maker.example.org/other",
          "/about",
          "https://shop.news.example.net/",
          "https://t.me/DroneWatchUA/123",
          "https://t.me/s/dronewatchua",
        ],
        page,
      ),
    ).toEqual(["maker.example.org", "tg:dronewatchua"]);
  });

  it("keeps out what is not a public page or a channel", () => {
    expect(
      linkKeys(
        [
          "mailto:a@maker.example.org",
          "javascript:alert(1)",
          "tel:112",
          "https://",
          "https://169.254.169.254/latest",
          "http://[::1]/",
          "http://localhost:3000/",
          "https://db.internal/",
          "https://t.me/+AbCdEfGhIjK",
          "https://t.me/joinchat/AAAA",
          "https://t.me/addlist/AbCdEf",
          "https://t.me/some_shop_bot",
          "https://t.me/c/1234567/8",
        ],
        page,
      ),
    ).toEqual([]);
  });

  it("keeps absolute links when the item's own address is relative or missing", () => {
    for (const own of ["/story", ""])
      expect(linkKeys(["https://maker.example.org/", "/about"], own)).toEqual([
        "maker.example.org",
      ]);
  });

  it("stops at the cap, so a page of links cannot fill the archive", () => {
    const many = Array.from({ length: 500 }, (_, i) => `https://h${i}.example.org/`);
    expect(linkKeys(many, page)).toHaveLength(MAX_LINK_KEYS);
  });
});

describe("the collector keeps where a post links", () => {
  const serve = (pages: Record<string, string>) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: unknown) => {
        const body = pages[String(u)];
        return new Response(body ?? "", { status: body === undefined ? 404 : 200 });
      }),
    );
  const read = async (s: { platform: "RSS" | "Web" | "Telegram"; handle: string }) => {
    const r = await fetchOne(s, { article: extractArticle });
    if (!r.ok) throw new Error(r.error);
    return r.posts;
  };
  const LONG = "The brigade flew the drone for the first time this week, officers said. ".repeat(8);
  const item = (description: string) =>
    `<?xml version="1.0"?><rss><channel><item><title>New interceptor drone shown</title>
     <link>${page}</link><guid>${page}</guid><description>${description}</description></item></channel></rss>`;

  it("from a feed item's own markup, wrapped or escaped", async () => {
    const cdata = `<![CDATA[<p>${LONG} <a class="x" href="https://maker.example.org/a?b=1&amp;c=2">Maker</a></p>]]>`;
    const escaped = `&lt;p&gt;${LONG} &lt;a href=&quot;https://maker.example.org/a&quot;&gt;Maker&lt;/a&gt;&lt;/p&gt;`;
    for (const description of [cdata, escaped]) {
      serve({ "https://news.example.net/feed": item(description) });
      const [p] = await read({ platform: "RSS", handle: "https://news.example.net/feed" });
      expect(p!.linksTo).toEqual(["maker.example.org"]);
      // The text the figures are read from is what it was: the address is not written into it.
      if (description === cdata) expect(p!.text).not.toContain("maker.example.org");
    }
  });

  it("without losing a picture the item carries", async () => {
    const img = `<img alt="speed &gt; 5" src="https://news.example.net/i.jpg">`;
    serve({
      "https://news.example.net/feed": item(`<![CDATA[${LONG} ${img} below &lt; a limit]]>`),
    });
    const [p] = await read({ platform: "RSS", handle: "https://news.example.net/feed" });
    expect(p!.media).toEqual([{ url: "https://news.example.net/i.jpg", kind: "inline" }]);
  });

  it("from the article behind a teaser, beside the teaser's own", async () => {
    serve({
      "https://news.example.net/feed": item(
        `<![CDATA[Short. <a href="https://first.example.org/">First</a>]]>`,
      ),
      [page]: `<html><body><nav><a href="https://menu.example.org/">Menu</a></nav><article><h1>New drone</h1>
        <p>${LONG}</p><p>${LONG} As <a href="https://second.example.org/report">reported</a>.</p></article></body></html>`,
    });
    const [p] = await read({ platform: "RSS", handle: "https://news.example.net/feed" });
    expect(p!.text.length).toBeGreaterThan(400);
    expect(p!.linksTo).toEqual(["first.example.org", "second.example.org"]);
  });

  it("from an article a news page leads to", async () => {
    serve({
      "https://news.example.net/news": `<a href="/story">The new interceptor drone was shown today</a>`,
      [page]: `<html><body><article><h1>New drone</h1><p>${LONG}</p><p>${LONG} <a href="https://maker.example.org/x">Maker</a></p></article></body></html>`,
    });
    const posts = await read({ platform: "Web", handle: "https://news.example.net/news" });
    expect(posts.find((p) => p.url === page)!.linksTo).toEqual(["maker.example.org"]);
  });

  it("from a Telegram post's words and the channel it was forwarded from", async () => {
    const wrap = (from: string, text: string) =>
      `<div class="tgme_widget_message_wrap"><div data-post="alpha/7">${from}
       <div class="tgme_widget_message_text js-message_text" dir="auto">${text}</div>
       <time datetime="2026-12-29T10:00:00+00:00"></time></div></div>`;
    serve({
      "https://t.me/s/alpha": wrap(
        `<a class="tgme_widget_message_forwarded_from_name" href="https://t.me/origin_chan/55">Origin</a>`,
        `Interceptor drone hits a Shahed, <a href="https://t.me/video_chan/9">video</a> and <a href="https://maker.example.org/">maker</a>`,
      ),
    });
    const [p] = await read({ platform: "Telegram", handle: "@alpha" });
    expect(p!.linksTo).toEqual(["tg:origin_chan", "tg:video_chan", "maker.example.org"]);
  });

  it("says nothing when a post links nowhere", async () => {
    serve({ "https://news.example.net/feed": item(LONG) });
    const [p] = await read({ platform: "RSS", handle: "https://news.example.net/feed" });
    expect(p).not.toHaveProperty("linksTo");
  });

  it("reads many and odd links in time that grows with their length", async () => {
    const odd = `<a ${'href="'.repeat(20_000)}>x</a>${"<a >".repeat(50_000)}<a href${" ".repeat(50_000)}>`;
    serve({ "https://news.example.net/feed": item(`<![CDATA[${LONG}${odd}]]>`) });
    const started = Date.now();
    await read({ platform: "RSS", handle: "https://news.example.net/feed" });
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("discovery counts links", () => {
  const NOW = Date.parse("2026-12-29T12:00:00Z");
  const src = (id: string, name: string, handle = `https://${id}.example.net/feed`) =>
    ({ id, name, platform: "RSS", handle, domain: "Multi", notes: "" }) satisfies MonitoredSource;
  const ALPHA = src("alpha", "Alpha Wire");
  const BETA = src("beta", "Beta Post");
  let n = 0;
  const post = (s: MonitoredSource, linksTo: string[] | undefined, url?: string): RawDispatch => ({
    id: `${s.id}|${++n}`,
    sourceId: s.id,
    sourceName: s.name,
    externalId: String(n),
    url: url ?? `https://${s.id}.example.net/${n}`,
    text: "An interceptor drone was shown",
    createdAt: new Date(NOW - 86_400_000).toISOString(),
    status: "processed",
    ...(linksTo ? { linksTo } : {}),
  });
  const keys = (posts: RawDispatch[], sources = [ALPHA, BETA]) =>
    findCandidates(posts, sources, { now: NOW }).map((c) => c.key);

  it("reaches the bar on links alone, for a host and for a channel", () => {
    const to = ["maker.example.org", "tg:dronewatchua"];
    expect(keys([post(ALPHA, to), post(ALPHA, to), post(BETA, to)]).sort()).toEqual(to);
  });

  it("counts a post that names and links the same place once", () => {
    const both = { ...post(ALPHA, ["maker.example.org"]), text: "See https://maker.example.org/x" };
    expect(keys([both, post(BETA, ["maker.example.org"])])).toEqual([]);
  });

  it("takes two names of one site as one outlet", () => {
    const keysOf = (...k: string[]) => onePerSite(k.map((key) => ({ key }))).map((c) => c.key);
    expect(keysOf("cnn.com", "edition.cnn.com", "tg:cnn", "bbc.com")).toEqual([
      "cnn.com",
      "tg:cnn",
      "bbc.com",
    ]);
    expect(sameKeyOrSite(["tg:alpha"], "tg:alphabet")).toBe(false);
    expect(sameKeyOrSite(["one.example.org"], "two.example.org")).toBe(false);
  });

  it("never proposes a blocklisted host, and lists it as blocked", () => {
    const p = () => post(ALPHA, ["youtube.com", "send.monobank.ua"]);
    expect(keys([p(), p(), post(BETA, ["youtube.com", "send.monobank.ua"])])).toEqual([]);
    expect(blockedCitations(p())).toEqual(["youtube.com", "monobank.ua"]);
  });

  it("knows a followed source by the host its posts stand on, when the site has moved", () => {
    const moved = src("moved", "Moved News", "https://old-name.example.com/feed");
    const own = [1, 2, 3].map((i) => post(moved, undefined, `https://new-name.example.org/${i}`));
    const to = ["new-name.example.org"];
    const cites = [post(ALPHA, to), post(ALPHA, to), post(BETA, to)];
    expect(keys([...own, ...cites], [ALPHA, BETA, moved])).toEqual([]);
    // A feed that collects other people's articles owns none of their sites.
    const mixed = [1, 2, 3, 4, 5, 6, 7].map((i) =>
      post(moved, undefined, `https://s${i}.example.com/`),
    );
    expect(keys([...own, ...mixed, ...cites], [ALPHA, BETA, moved])).toEqual(to);
  });
});

describe("the fetch test", () => {
  const drone = (name: string, over: Partial<Drone> = {}) =>
    ({ id: name, name, aliases: [], ...over }) as unknown as Drone;
  const count = topicCounter([
    drone("Zarnitsa", { cyrillic: "Зарница" }),
    drone("Orca"),
    drone("X1"),
  ]);

  it("does not take general news for drone news", () => {
    // The pipeline's gate keeps all four: "EW" matches the end of "new", "crew", "few" and "view".
    const news = ["A new tax bill", "The crew was saved", "Few voters turned out", "In our view"];
    expect(count(news)).toEqual({ parsed: 4, onTopic: 0, naming: 0 });
    // "бла" is a UAV on its own and three letters of "region", "cloudy" and "thank".
    const local = ["В Московской области дождь", "Погода: облачно", "Благодарим за помощь"];
    expect(count(local).onTopic).toBe(0);
    expect(count(["Сбит БЛА над морем", "Сбито 5 БпЛА", "Работа дронов"]).onTopic).toBe(3);
    expect(count(["Heavy EW use along the front", "Засоби РЭБ"]).onTopic).toBe(2);
  });

  it("counts a system named as a whole word, as it is catalogued", () => {
    expect(count(["The Zarnitsa flew", "«Зарница» летит", "Orca-class"]).naming).toBe(3);
    expect(count(["Zarnitsas and Orcadia", "an orca was seen", "the X1 phone"]).naming).toBe(0);
  });

  it("an empty catalogue names nothing", () => {
    expect(topicCounter([])(["A drone"])).toEqual({ parsed: 1, onTopic: 1, naming: 0 });
  });

  it("asks for enough posts, enough of them on topic, and a system", () => {
    expect(fetchTestFailure({ parsed: 4, onTopic: 4, naming: 4 })).toBe(
      "only 4 parsed posts, 5 needed",
    );
    expect(fetchTestFailure({ parsed: 20, onTopic: 5, naming: 2 })).toBe(
      "5 of 20 parsed posts on topic, 6 needed",
    );
    expect(fetchTestFailure({ parsed: 20, onTopic: 15, naming: 0 })).toBe(
      "none of 20 parsed posts names a system in the catalogue",
    );
    expect(fetchTestFailure({ parsed: 20, onTopic: 6, naming: 1 })).toBeNull();
    expect(fetchTestFailure({ parsed: 10, onTopic: 3, naming: 1 })).toBeNull();
  });

  it("puts the one naming most systems first, then the one most on topic", () => {
    const a = { parsed: 20, onTopic: 7, naming: 6 };
    const b = { parsed: 20, onTopic: 20, naming: 1 };
    const c = { parsed: 10, onTopic: 5, naming: 1 };
    expect([c, b, a].sort(byWorth)).toEqual([a, b, c]);
  });
});
