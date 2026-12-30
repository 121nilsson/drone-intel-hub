import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { extractArticle } from "@/shared/infra/article.server";
import { fetchOne } from "@/shared/infra/sources/fetch-posts";
import { dateHolds, statedDate } from "@/shared/infra/sources/page-date";

/** The day a page states in its markup. The cases are pages fetched on 2026-12-30, shortened. */
const read = (head: string, body = "") =>
  statedDate(
    parseHTML(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`)
      .document as unknown as Document,
    "https://example.com/news/a-drone",
  );
const meta = (content: string) => `<meta property="article:published_time" content="${content}">`;
const ld = (data: unknown) =>
  `<script type="application/ld+json">${typeof data === "string" ? data : JSON.stringify(data)}</script>`;

describe("statedDate", () => {
  it("reads the meta element, in UTC", () => {
    expect(read(meta("2026-12-24T13:52:04+02:00"))).toEqual({
      value: "2026-12-24T11:52:04.000Z",
      field: "article:published_time",
      original: "2026-12-24T13:52:04+02:00",
    });
    expect(read(meta("2025-01-23T04:49:55+0300"))?.value).toBe("2025-01-23T01:49:55.000Z");
    expect(read(meta("2026-06-30 23:44:00"))?.value).toBe("2026-06-30T23:44:00.000Z");
  });

  it("reads an article in JSON-LD, alone, in a list or in a graph", () => {
    const article = { "@type": "NewsArticle", datePublished: "2023-03-28" };
    for (const data of [article, [article], { "@graph": [{ "@type": "WebSite" }, article] }])
      expect(read(ld(data))).toMatchObject({ value: "2023-03-28", field: "datePublished" });
    expect(read(ld({ "@type": ["Report"], datePublished: "2023-03-28" }))?.value).toBe(
      "2023-03-28",
    );
  });

  it("takes no date from a page that is no article: a product page says today what it says today", () => {
    expect(
      read(ld({ "@graph": [{ "@type": "WebPage", datePublished: "2020-08-24T13:57:25Z" }] })),
    ).toBeUndefined();
    expect(read(ld({ "@type": "Article", dateModified: "2026-08-02" }))).toBeUndefined();
  });

  it("does not take a comment's or a related article's date for the page's", () => {
    const comment = { "@type": "Comment", datePublished: "2026-12-30" };
    const related = { "@type": "Article", datePublished: "2026-12-29" };
    expect(
      read(
        ld({
          "@type": "Article",
          datePublished: "2025-12-30T11:33:00Z",
          comment: [comment],
          isPartOf: related,
        }),
      )?.value,
    ).toBe("2025-12-30T11:33:00.000Z");
    expect(read(ld({ "@type": "WebPage", hasPart: [related] }))).toBeUndefined();
  });

  it("has no date for a page that states two days, and one for the same moment in two zones", () => {
    expect(
      read(meta("2026-11-02T10:00:00Z") + ld({ "@type": "Article", datePublished: "2026-11-05" })),
    ).toBeUndefined();
    expect(
      read(
        meta("2026-11-02T22:36:18Z") +
          ld({ "@type": "NewsArticle", datePublished: "2026-11-03T01:36:18+03:00" }),
      )?.value,
    ).toBe("2026-11-02T22:36:18.000Z");
  });

  it("reads a broken JSON-LD block past", () => {
    expect(
      read(ld("{not json") + ld({ "@type": "Article", datePublished: "2023-11-07" }))?.value,
    ).toBe("2023-11-07");
  });

  it("refuses what is no whole date", () => {
    for (const s of [
      "",
      "2026",
      "2026-11",
      "2026-17-08",
      "2026-02-31T10:00:00Z",
      "03 / 11 / 2026 3:00 pm",
      "03/11/2026",
      "3 hours ago",
      "1970-01-01T00:00:00Z",
      "0001-01-01T00:00:00",
      "2026-11-02T25:00:00Z",
      `2026-11-02${" ".repeat(10)}<b>${"x".repeat(200)}`,
    ])
      expect(read(meta(s.replace(/"/g, ""))), s).toBeUndefined();
  });

  it("takes a day and a moment on it for one statement, whatever the zone", () => {
    expect(
      read(
        meta("2026-11-02T23:00:00-05:00") + ld({ "@type": "Article", datePublished: "2026-11-02" }),
      )?.value,
    ).toBe("2026-11-03T04:00:00.000Z");
  });

  it("reads the meta element under either attribute", () => {
    expect(read('<meta name="article:published_time" content="2026-11-02">')?.value).toBe(
      "2026-11-02",
    );
  });

  it("leaves a JSON-LD article that gives another page's address", () => {
    const at = (over: object) =>
      read(
        ld([
          { "@type": "Product" },
          { "@type": "NewsArticle", datePublished: "2019-05-04", ...over },
        ]),
      )?.value;
    expect(at({ url: "https://example.com/news/another" })).toBeUndefined();
    expect(at({ mainEntityOfPage: { "@id": "/news/another/" } })).toBeUndefined();
    for (const own of [
      { url: "https://www.example.com/News/A%2Ddrone/" },
      { mainEntityOfPage: "https://example.com/news/a-drone#article" },
      { mainEntityOfPage: { "@id": "https://example.com/" } },
      { mainEntityOfPage: { "@id": "https://example.com/?p=12" } },
      { url: "https://example.com/news/a-drone?utm_source=x" },
      { url: 7, mainEntityOfPage: null },
    ])
      expect(at(own), JSON.stringify(own)).toBe("2019-05-04");
  });

  it("does not throw, and reads no list, on markup made to be hard", () => {
    const deep = "[".repeat(50_000) + "]".repeat(50_000);
    expect(read(ld(deep) + ld("null") + ld("7"))).toBeUndefined();
    const many = Array.from({ length: 150_000 }, () => ({
      "@type": "Article",
      datePublished: "2026-11-02",
    }));
    expect(read(ld(many))?.value).toBe("2026-11-02");
    const one = '<b class="article-date">November 3, 2026</b>';
    expect(read("", one.repeat(20))?.value).toBe("2026-11-03");
    expect(read("", one.repeat(21))).toBeUndefined();
  });

  it("reads a time element marked as the publication when nothing above states one", () => {
    const time = (attrs: string, text = "") => `<time ${attrs}>${text}</time>`;
    const article = '<meta property="og:type" content="article">';
    const under = (html: string) => `<article><h1>A drone</h1>${html}</article>`;
    const own = time('class="published" datetime="2026-09-10"');
    expect(read(article, under(own))?.value).toBe("2026-09-10");
    expect(read(article, `<main><h1>A drone</h1><div>${own}</div></main>`)?.value).toBe(
      "2026-09-10",
    );
    // A product page with one news item under it, and an article with one comment or teaser.
    expect(read("", under(own))).toBeUndefined();
    for (const beside of [
      own,
      `<h1>A drone</h1><section class="latest-news"><article>${own}</article></section>`,
      `<main><h1>A drone</h1><section class="latest-news">${own}</section></main>`,
      under(`<aside>${own}</aside>`),
      under(`<footer>${own}</footer>`),
      under(`<ol class="Comment-list"><li>${own}</li></ol>`),
      under(`<article>${own}</article>`),
    ])
      expect(read(article, beside), beside).toBeUndefined();
    const shown = (attrs: string, text = "") => under(time(attrs, text));
    expect(
      read(article, shown('class="entry-date published updated"', "12 января 2022"))?.value,
    ).toBe("2022-01-12");
    expect(
      read(article, shown('itemprop="datePublished" datetime="2026-10-19T22:06:53+02:00"'))?.value,
    ).toBe("2026-10-19T20:06:53.000Z");
    expect(read(article, shown('datetime="2026-12-24"', "24 December 2026"))).toBeUndefined();
    // The list of other articles carries the same class.
    expect(
      read(
        article,
        under(
          time('class="published" datetime="2026-09-10"') +
            time('class="published" datetime="2026-11-02"'),
        ),
      ),
    ).toBeUndefined();
    expect(
      read(meta("2026-11-07T10:00:00Z"), time('class="published" datetime="2026-12-30"'))?.value,
    ).toBe("2026-11-07T10:00:00.000Z");
  });

  it("reads the one mark Defense Express has, and not its list of news", () => {
    const list = '<div class="news-date">Dec 28, 2026</div>';
    expect(read("", `<div class="article-date">November 3, 2026</div>${list}`)?.value).toBe(
      "2026-11-03",
    );
    expect(read("", `<div class="article-date">11 листопада 2024, 10:27</div>`)?.value).toBe(
      "2024-11-11",
    );
    expect(read("", list)).toBeUndefined();
  });
});

describe("dateHolds", () => {
  const on = (value: string) => ({ value, field: "x", original: value });
  it("refuses a day after the one the page was stored, in the page's own zone", () => {
    expect(dateHolds(on("2026-11-06"), "2026-11-06T09:00:00Z")).toBe(true);
    // Defense Express, read at 22:50 UTC: past midnight in Kyiv.
    expect(dateHolds(on("2026-11-07"), "2026-11-06T22:50:13Z")).toBe(true);
    expect(dateHolds(on("2026-11-07"), "2026-11-06T09:00:00Z")).toBe(false);
    expect(dateHolds(on("2026-11-08T00:00:00.000Z"), "2026-11-06T22:50:13Z")).toBe(false);
    expect(dateHolds(on("2026-11-06"), "")).toBe(false);
  });
});

describe("collecting a page", () => {
  const paragraphs = Array.from(
    { length: 8 },
    (_, i) =>
      `<p>Paragraph ${i} says that the drone flew over the range for an hour and came back to its crew.</p>`,
  ).join("");
  const page = (head: string) =>
    `<!doctype html><html><head><title>A drone</title><meta property="og:type" content="article">${head}</head><body><article><h1>A drone</h1>${paragraphs}</article></body></html>`;
  const collect = async (html: string) => {
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response(html)) as typeof fetch;
    try {
      const r = await fetchOne(
        { platform: "Web", handle: "https://example.com/a" },
        { article: extractArticle },
      );
      return r.ok ? r.posts[0]! : undefined;
    } finally {
      globalThis.fetch = real;
    }
  };

  it("gives the post the page's date and says where it stood", async () => {
    expect(await collect(page(meta("2026-11-02T17:03:14+00:00")))).toMatchObject({
      date: "2026-11-02T17:03:14.000Z",
      provenance: {
        adapterId: "web",
        sourceTimestamp: {
          field: "article:published_time",
          semantics: "source_published",
          originalValue: "2026-11-02T17:03:14+00:00",
          evidence: "declared",
        },
      },
    });
  });

  it("dates the articles an index page links to, and keeps a feed's own date", async () => {
    const article = page(meta("2026-11-02T17:03:14+00:00"));
    const answers: Record<string, string> = {
      "https://example.com/news": `<html><body><a href="/news/a-long-enough-story">A drone was shown to officers at the fair today</a></body></html>`,
      "https://example.com/feed": `<rss><channel><item><title>A drone was shown to officers at the fair today</title><link>https://example.com/news/a-long-enough-story</link><pubDate>Tue, 03 Nov 2026 08:00:00 +0000</pubDate></item><item><title>A second drone was shown to officers at the fair</title><link>https://example.com/news/another-story</link></item></channel></rss>`,
    };
    const fetchLink = async () => new Response(article);
    const get = async (platform: "Web" | "RSS", handle: string) => {
      const r = await fetchOne(
        { platform, handle },
        {
          article: extractArticle,
          fetchLink,
          fetchHandle: async (url) => new Response(answers[url]!),
        },
      );
      return r.ok ? r.posts : [];
    };
    const linked = (await get("Web", "https://example.com/news")).find((p) =>
      p.id.endsWith("a-long-enough-story"),
    );
    expect(linked).toMatchObject({
      date: "2026-11-02T17:03:14.000Z",
      provenance: { adapterId: "web" },
    });
    const feed = await get("RSS", "https://example.com/feed");
    expect(feed.map((p) => p.text.includes("Paragraph 3"))).toEqual([true, true]);
    expect(feed.map((p) => p.date)).toEqual([
      "Tue, 03 Nov 2026 08:00:00 +0000",
      "2026-11-02T17:03:14.000Z",
    ]);
    expect(feed.map((p) => p.provenance?.adapterId)).toEqual(["rss", "rss"]);
  });

  it("gives none for a page without one or with one to come", async () => {
    for (const head of ["", meta("2999-01-01T00:00:00Z")]) {
      const post = await collect(page(head));
      expect(post?.text).toContain("Paragraph 3");
      expect(post).not.toHaveProperty("date");
      expect(post?.provenance).toEqual({ adapterId: "web" });
    }
  });
});
