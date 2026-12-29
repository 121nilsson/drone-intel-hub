// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";
import { cleanMediaUrl, dedupeMedia, looksDecorative } from "@/entities/media/collect-media";
import { fetchOne } from "@/shared/infra/sources/fetch-posts";
import { extractArticle, extractArticleText } from "@/shared/infra/article.server";
import { collectSource, type Fetcher } from "@/shared/infra/ingest/collect";
import type { MonitoredSource } from "@/entities/source/types";
import type { RawDispatch } from "@/entities/dispatch/types";
import { LocalDispatchRepository } from "@/shared/infra/storage/local-repository";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";

const ok = (body: string) => Promise.resolve(new Response(body, { status: 200 }));
afterEach(() => vi.unstubAllGlobals());

describe("cleanMediaUrl", () => {
  it("decodes entities, resolves against the base and keeps https only", () => {
    expect(cleanMediaUrl("https://c.test/a.jpg?x=1&amp;y=2")).toBe("https://c.test/a.jpg?x=1&y=2");
    expect(cleanMediaUrl("/img/a.jpg", "https://c.test/p/q")).toBe("https://c.test/img/a.jpg");
    expect(cleanMediaUrl("http://c.test/a.jpg")).toBeUndefined();
    expect(cleanMediaUrl("javascript:alert(1)")).toBeUndefined();
    expect(cleanMediaUrl("data:image/png;base64,AAAA")).toBeUndefined();
    expect(cleanMediaUrl("blob:https://c.test/1")).toBeUndefined();
    expect(cleanMediaUrl("https://user:pw@c.test/a.jpg")).toBeUndefined();
    expect(cleanMediaUrl(`https://c.test/${"a".repeat(2000)}`)).toBeUndefined();
  });
});

describe("dedupeMedia and looksDecorative", () => {
  it("keeps the first of each URL and caps", () => {
    const items = Array.from({ length: 12 }, (_, i) => ({
      url: `https://c.test/${i % 10}.jpg`,
      kind: "inline" as const,
    }));
    const out = dedupeMedia(items);
    expect(out).toHaveLength(8);
    expect(out[0]!.url).toBe("https://c.test/0.jpg");
  });
  it("flags obvious decoration", () => {
    expect(looksDecorative("https://c.test/a.jpg", { width: 40 })).toBe(true);
    expect(looksDecorative("https://c.test/sprite.png")).toBe(true);
    expect(looksDecorative("https://c.test/a.svg")).toBe(true);
    expect(looksDecorative("https://c.test/a.gif?x=1")).toBe(true);
    expect(looksDecorative("https://c.test/a.jpg", { cls: "user-avatar" })).toBe(true);
    expect(looksDecorative("https://c.test/photo.jpg", { width: 800, height: 600 })).toBe(false);
  });
});

const tgPost = (n: number, inner: string, text?: string) =>
  `<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message text_not_supported_wrap js-widget_message" data-post="chan/${n}">
  <div class="tgme_widget_message_user"><a href="https://t.me/chan"><i class="tgme_widget_message_user_photo bgcolor0"><img src="https://cdn1.telesco.pe/file/avatar.jpg"></i></a></div>
  <div class="tgme_widget_message_bubble">${inner}${
    text === undefined
      ? ""
      : `<div class="tgme_widget_message_text js-message_text" dir="auto">${text}</div>`
  }<a class="tgme_widget_message_date" href="https://t.me/chan/${n}"><time datetime="2026-12-01T10:00:00+00:00" class="time">10:00</time></a></div></div></div>`;

const photo = (u: string) =>
  `<a class="tgme_widget_message_photo_wrap 5109473995509140547 1189642119_460000323" href="https://t.me/chan/1" style="width:800px;background-image:url('${u}')"></a>`;

const telegram = async (...posts: string[]) => {
  vi.stubGlobal("fetch", () => ok(posts.join("\n")));
  const r = await fetchOne({ platform: "Telegram", handle: "chan" });
  if (!r.ok) throw new Error(r.error);
  return r.posts;
};

describe("Telegram media", () => {
  it("keeps a photo-only post that has no text block", async () => {
    const posts = await telegram(tgPost(1, photo("https://cdn1.telesco.pe/file/a.jpg")));
    expect(posts).toHaveLength(1);
    expect(posts[0]!.text).toBe("");
    expect(posts[0]!.media).toEqual([{ url: "https://cdn1.telesco.pe/file/a.jpg", kind: "photo" }]);
  });

  it("yields an album's photos in order and never the avatar", async () => {
    const posts = await telegram(
      tgPost(
        2,
        photo("https://cdn1.telesco.pe/file/1.jpg") + photo("https://cdn1.telesco.pe/file/2.jpg"),
        "Shahed-136 wreckage found near the substation this morning",
      ),
    );
    expect(posts[0]!.media!.map((m) => m.url)).toEqual([
      "https://cdn1.telesco.pe/file/1.jpg",
      "https://cdn1.telesco.pe/file/2.jpg",
    ]);
    expect(posts[0]!.media!.some((m) => m.url.includes("avatar"))).toBe(false);
  });

  it("yields a video still as video_thumb", async () => {
    const posts = await telegram(
      tgPost(
        3,
        `<i class="tgme_widget_message_video_thumb" style="background-image:url('https://cdn1.telesco.pe/file/v.jpg')"></i>`,
      ),
    );
    expect(posts[0]!.media).toEqual([
      { url: "https://cdn1.telesco.pe/file/v.jpg", kind: "video_thumb" },
    ]);
  });

  it("still drops a short text-only post, and a short post with only a link preview", async () => {
    const preview = `<div class="tgme_widget_message_link_preview"><i class="link_preview_image" style="background-image:url('https://cdn4.telesco.pe/file/p.jpg')"></i></div>`;
    const posts = await telegram(tgPost(4, "", "too short"), tgPost(5, preview, "also short"));
    expect(posts).toHaveLength(0);
  });

  it("keeps a long post's link preview as link_preview", async () => {
    const preview = `<i class="link_preview_image" style="background-image:url('https://cdn4.telesco.pe/file/p.jpg')"></i>`;
    const posts = await telegram(
      tgPost(6, preview, "A sufficiently long message about a drone programme"),
    );
    expect(posts[0]!.media).toEqual([
      { url: "https://cdn4.telesco.pe/file/p.jpg", kind: "link_preview" },
    ]);
  });

  it("decodes entities and drops http and javascript links", async () => {
    const posts = await telegram(
      tgPost(
        7,
        photo("https://cdn1.telesco.pe/file/a.jpg?x=1&amp;y=2") +
          photo("http://cdn1.telesco.pe/file/b.jpg") +
          photo("javascript:alert(1)"),
      ),
    );
    expect(posts[0]!.media).toEqual([
      { url: "https://cdn1.telesco.pe/file/a.jpg?x=1&y=2", kind: "photo" },
    ]);
  });
});

const rss = (item: string) =>
  `<?xml version="1.0"?><rss xmlns:media="http://search.yahoo.com/mrss/"><channel><item>${item}</item></channel></rss>`;
const LONG = "A long enough description of a drone programme, well past forty characters.";

const rssPosts = async (item: string) => {
  vi.stubGlobal("fetch", () => ok(rss(item)));
  const r = await fetchOne({ platform: "RSS", handle: "https://f.test/feed" });
  if (!r.ok) throw new Error(r.error);
  return r.posts;
};

describe("RSS media", () => {
  it("reads enclosure, media:content and media:thumbnail", async () => {
    const posts = await rssPosts(`<title>Title</title><link>https://f.test/a</link>
      <description>${LONG}</description>
      <enclosure url="https://f.test/e.jpg" type="image/jpeg" length="1"/>
      <enclosure url="https://f.test/a.mp3" type="audio/mpeg" length="1"/>
      <enclosure url="https://f.test/untyped.png" length="1"/>
      <media:content url="https://f.test/m.jpg" medium="image"/>
      <media:content url="https://f.test/m.mp4" medium="video"/>
      <media:thumbnail url="https://f.test/t.jpg"/>`);
    expect(posts[0]!.media!.map((m) => m.url)).toEqual([
      "https://f.test/e.jpg",
      "https://f.test/untyped.png",
      "https://f.test/m.jpg",
      "https://f.test/t.jpg",
    ]);
    expect(posts[0]!.media!.every((m) => m.kind === "enclosure")).toBe(true);
  });

  it("reads inline images in CDATA and in entity-encoded content, skipping decoration", async () => {
    const cdata = await rssPosts(`<title>T</title><link>https://f.test/a</link>
      <description><![CDATA[<p>${LONG}</p><img src="https://f.test/i.jpg"><img src="https://f.test/icon.png"><img src="https://f.test/s.jpg" width="20">]]></description>`);
    expect(cdata[0]!.media).toEqual([{ url: "https://f.test/i.jpg", kind: "inline" }]);
    const encoded = await rssPosts(`<title>T</title><link>https://f.test/a</link>
      <description>&lt;p&gt;${LONG}&lt;/p&gt;&lt;img src=&quot;https://f.test/e.jpg?a=1&amp;amp;b=2&quot;&gt;</description>`);
    expect(encoded[0]!.media).toEqual([{ url: "https://f.test/e.jpg?a=1&b=2", kind: "inline" }]);
  });

  it("keeps a short item that has an enclosure, drops one that has only an inline image", async () => {
    const withEnclosure = await rssPosts(
      `<title>Short</title><link>https://f.test/a</link><enclosure url="https://f.test/e.jpg" type="image/jpeg"/>`,
    );
    expect(withEnclosure).toHaveLength(1);
    const inlineOnly = await rssPosts(
      `<title>Short</title><link>https://f.test/a</link><description>&lt;img src="https://f.test/i.jpg"&gt;</description>`,
    );
    expect(inlineOnly).toHaveLength(0);
  });

  it("caps at 8 and drops http links", async () => {
    const encl = Array.from(
      { length: 12 },
      (_, i) => `<enclosure url="https://f.test/${i}.jpg" type="image/jpeg"/>`,
    ).join("");
    const posts = await rssPosts(
      `<title>T</title><link>https://f.test/a</link><description>${LONG}</description>${encl}<enclosure url="http://f.test/x.jpg" type="image/jpeg"/>`,
    );
    expect(posts[0]!.media).toHaveLength(8);
  });
});

const PARA =
  "The report describes a strike on an energy substation in the Odesa region, with air defences engaging a formation of loitering munitions and transformer damage reported by the grid operator earlier that morning.";
const page = (head: string, body: string, paragraphs = 4) =>
  `<!doctype html><html><head><title>Report</title>${head}</head><body><main><article><h1>Shahed strike on Odesa</h1>
  ${Array.from({ length: paragraphs }, () => `<p>${PARA}</p>`).join("\n")}${body}</article></main></body></html>`;

describe("extractArticle media", () => {
  it("returns the lead image first and body images as inline", async () => {
    const r = await extractArticle(
      page(
        `<meta property="og:image" content="https://x.test/lead.jpg?a=1&amp;b=2">`,
        `<figure><img src="/img/body.jpg"></figure><img src="data:image/gif;base64,R0lG" data-src="https://x.test/lazy.jpg"><img srcset="https://x.test/s1.jpg 400w, https://x.test/s2.jpg 1200w"><img src="https://x.test/logo.png"><img src="https://x.test/tiny.jpg" width="30">`,
      ),
      "https://x.test/report",
    );
    expect(r).not.toBeNull();
    expect(r!.media).toEqual([
      { url: "https://x.test/lead.jpg?a=1&b=2", kind: "lead" },
      { url: "https://x.test/img/body.jpg", kind: "inline" },
      { url: "https://x.test/lazy.jpg", kind: "inline" },
      { url: "https://x.test/s2.jpg", kind: "inline" },
    ]);
  });

  it("gives no media for a body that is rejected, and the text wrapper is unchanged", async () => {
    const thin = page(`<meta property="og:image" content="https://x.test/lead.jpg">`, "", 1);
    expect(await extractArticle(thin, "https://x.test/r")).toBeNull();
    const full = page("", "");
    expect(await extractArticleText(full, "https://x.test/r")).toBe(
      (await extractArticle(full, "https://x.test/r"))!.text,
    );
  });

  it("merges the article's pictures into a followed post when `article` is injected", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", () =>
      ok(
        rss(
          `<title>Teaser</title><link>https://f.test/a</link><description>${LONG}</description><enclosure url="https://f.test/e.jpg" type="image/jpeg"/>`,
        ),
      ),
    );
    const r = await fetchOne(
      { platform: "RSS", handle: "https://f.test/feed" },
      {
        article: async (_h, url) => {
          calls.push(url);
          return {
            text: "Body ".repeat(120),
            media: [
              { url: "https://f.test/e.jpg", kind: "lead" },
              { url: "https://f.test/b.jpg", kind: "inline" },
            ],
          };
        },
      },
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.posts[0]!.text).toContain("Body");
    expect(r.posts[0]!.media).toEqual([
      { url: "https://f.test/e.jpg", kind: "enclosure" },
      { url: "https://f.test/b.jpg", kind: "inline" },
    ]);
  });

  it("adds no media from a body that is too short", async () => {
    vi.stubGlobal("fetch", () =>
      ok(
        rss(`<title>Teaser</title><link>https://f.test/a</link><description>${LONG}</description>`),
      ),
    );
    const r = await fetchOne(
      { platform: "RSS", handle: "https://f.test/feed" },
      {
        article: async () => ({
          text: "short",
          media: [{ url: "https://f.test/b.jpg", kind: "inline" }],
        }),
      },
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.posts[0]!.media).toBeUndefined();
  });
});

describe("collectSource media", () => {
  const src = { id: "s1", name: "Src", platform: "Telegram" } as MonitoredSource;
  const NEW = "A different long enough teaser that has not been stored by any earlier run.";
  let repo: LocalDispatchRepository;
  beforeEach(async () => {
    localStorage.clear();
    const store = new LocalStorageStore();
    const stored: RawDispatch = {
      id: "other|1",
      sourceId: "other",
      sourceName: "Other",
      externalId: "1",
      url: "https://n.test/same",
      text: "x",
      createdAt: "2026-10-01T00:00:00.000Z",
      status: "processed",
    };
    await store.seed("dispatches", [stored]);
    repo = new LocalDispatchRepository();
    await repo.attach(store);
  });
  const run = (posts: unknown[]) =>
    collectSource(src, (async () => ({ ok: true, posts })) as unknown as Fetcher, repo);

  it("stores links and mediaLed on a picture post, none on a text post", async () => {
    await run([
      {
        id: "a",
        url: "https://t.me/c/a",
        text: "",
        media: [{ url: "https://c.test/1.jpg", kind: "photo" }],
      },
      { id: "b", url: "https://t.me/c/b", text: NEW },
      {
        id: "c",
        url: "https://t.me/c/c",
        text: "",
        media: [{ url: "https://c.test/p.jpg", kind: "link_preview" }],
      },
    ]);
    const a = repo.list().find((d) => d.id === "s1|a")!;
    expect(a.media).toEqual([{ url: "https://c.test/1.jpg", kind: "photo" }]);
    expect(a.mediaLed).toBe(true);
    const b = repo.list().find((d) => d.id === "s1|b")!;
    expect("media" in b).toBe(false);
    expect("mediaLed" in b).toBe(false);
    const c = repo.list().find((d) => d.id === "s1|c")!;
    expect(c.media).toHaveLength(1);
    expect(c.mediaLed).toBeUndefined();
  });

  it("stores where a post links, and no field on one that links nowhere", async () => {
    const url = "https://t.me/c/";
    await run([
      { id: "l1", url: `${url}l1`, text: `${NEW} One.`, linksTo: ["maker.example.org"] },
      { id: "l2", url: `${url}l2`, text: "A second and unrelated post about the weather" },
    ]);
    const stored = (id: string) => repo.list().find((d) => d.id === `s1|${id}`)!;
    expect(stored("l1").linksTo).toEqual(["maker.example.org"]);
    expect("linksTo" in stored("l2")).toBe(false);
  });

  it("keeps links on a duplicate stub but never marks it media-led", async () => {
    await run([
      {
        id: "d",
        url: "https://n.test/same",
        text: "",
        media: [{ url: "https://c.test/1.jpg", kind: "photo" }],
      },
    ]);
    const d = repo.list().find((x) => x.id === "s1|d")!;
    expect(d.status).toBe("duplicate");
    expect(d.media).toEqual([{ url: "https://c.test/1.jpg", kind: "photo" }]);
    expect(d.mediaLed).toBeUndefined();
  });
});
