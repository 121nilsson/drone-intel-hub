/**
 * Article body extraction. Server-only.
 *
 * It needs a DOM, so the parser is imported lazily inside the function: `fetch-posts.ts` (which
 * the client imports the `FetchedPost` type from) reaches this through the injected `articleText`
 * callback rather than an import, and the browser never loads either dependency.
 *
 * Readability is the same algorithm Firefox Reader View uses. It strips navigation, related-story
 * blocks and boilerplate, which is exactly what the old anchor-text parser was serving up as posts.
 *
 * linkedom is the DOM implementation, not jsdom: jsdom pulls in tough-cookie, which needs the
 * deprecated `punycode/` builtin that this project's bundler cannot resolve, and it is an order of
 * magnitude heavier for what is a parse-and-walk.
 */

const MIN_CHARS = 400;
/**
 * Storage ceiling, not a prompt window. Long-form defence reporting states its facts past the
 * first few thousand characters (a 8000-char cut lost the back half of 2% of collected posts), so
 * what the source wrote is kept, and each consumer chooses its own context: the heuristic reads
 * all of it, the AI extractor has its own `EXTRACT_PROMPT_CHARS` budget. Still far below the
 * store's 500k document cap.
 */
const MAX_CHARS = 50_000;
/** Below this many paragraphs, the page is a stub or a redirect rather than a report. */
const MIN_PARAGRAPHS = 2;

import { articleParagraphs } from "./sources/content-filters";
import { statedDate, type PageDate } from "./sources/page-date";

import { cleanMediaUrl, dedupeMedia, looksDecorative } from "@/entities/media/collect-media";
import type { FetchedMedia } from "@/entities/media/types";

export async function extractArticleText(html: string, url: string): Promise<string | null> {
  return (await extractArticle(html, url))?.text ?? null;
}

/** The candidate of a `srcset` with the largest declared width (or density); order breaks ties. */
function largestSrcset(srcset: string): string | undefined {
  let best: { url: string; weight: number } | undefined;
  for (const part of srcset.split(",")) {
    const [u, d] = part.trim().split(/\s+/);
    if (!u) continue;
    const weight = d ? parseFloat(d) || 0 : 0;
    if (!best || weight > best.weight) best = { url: u, weight };
  }
  return best?.url;
}

const BLOCK =
  /^(?:br|p|div|section|article|li|ul|ol|dl|dt|dd|h[1-6]|table|tbody|tr|td|th|figure)$/i;
/** The text under a node, with a space where the page breaks the line: "<li><b>Range</b><p>150 km". */
function spaced(n: Node): string {
  if (n.nodeType === 3) return n.textContent ?? "";
  const inner = [...n.childNodes].map(spaced).join("");
  return BLOCK.test(n.nodeName) ? ` ${inner} ` : inner;
}
const wordsOf = (e: Element): string => spaced(e).replace(/\s+/g, " ").trim();

/** Whether a block is nothing but links: a teaser for another article, a tag, a share button. */
function onlyLinks(e: Element, text: string): boolean {
  let linked = 0;
  for (const a of e.querySelectorAll("a")) linked += wordsOf(a).length;
  return linked >= text.length * 0.9;
}

/** A list item without the lists inside it, whose items are blocks of their own. */
function itemText(li: Element): string {
  if (!li.querySelector("li")) return wordsOf(li);
  return [...li.childNodes]
    .filter((n) => !/^(?:ul|ol)$/i.test(n.nodeName))
    .map(spaced)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A table that only places things on the page: a cell with paragraphs of its own, not a value. */
const placesText = (row: Element): boolean =>
  !!row.querySelector("tr") ||
  [...row.children].some((c) => c.querySelectorAll("p,h2,h3,h4,li").length > 1);

/**
 * The article's blocks in reading order: paragraphs, subheadings, list items and table rows. Only
 * paragraphs were read before, and a maker states range, weight and endurance in a list or a table:
 * 65 of 462 measured figures in the articles fetched again on 2026-12-29 stood in one. A row of two
 * cells is written "- Range: 150 km" and a wider one keeps its cells apart, an empty one as a dash: the
 * two forms the verifier reads as a specification under the heading above it (`LIST_SPEC_ROW`), and
 * where a row with several values shows that they are several columns' (`identity.table_columns`).
 */
function blocksOf(body: Document): string[] {
  const out: string[] = [];
  for (const e of body.querySelectorAll("p,h2,h3,h4,li,tr")) {
    if (e.localName === "tr") {
      if (e.querySelector("tr")) continue;
      if (placesText(e)) {
        // Its paragraphs come as blocks of their own; a cell without any is read here.
        for (const c of e.children)
          if (!c.querySelector("p,h2,h3,h4,li") && wordsOf(c)) out.push(wordsOf(c));
        continue;
      }
      const cells = [...e.children].map(wordsOf);
      const filled = cells.filter(Boolean);
      if (filled.length < 2) out.push(...filled);
      else if (cells.length === 2) out.push(`- ${cells[0]!.replace(/\s*:$/, "")}: ${cells[1]}`);
      else out.push(`| ${cells.map((c) => c || "–").join(" | ")} |`);
      continue;
    }
    // A layout table that wraps the article holds its paragraphs in one cell: they stay paragraphs.
    const row = e.closest("tr");
    if ((row && !placesText(row)) || (e.localName !== "li" && e.closest("li"))) continue;
    const text = e.localName === "li" ? itemText(e) : wordsOf(e);
    if (!text || (text.length < 250 && onlyLinks(e, text))) continue;
    out.push(e.localName === "li" ? `- ${text}` : text);
  }
  return out;
}

/**
 * The article's text and the picture links it carried: the lead image first (read from the source
 * page, because Readability rewrites the document), then the images inside the article body.
 * A body that is rejected as too thin gives no pictures either. `links` are the addresses the body
 * links to, as the page wrote them. `published` is the day the page states (page-date.ts).
 */
export async function extractArticle(
  html: string,
  url: string,
): Promise<{
  text: string;
  media: FetchedMedia[];
  links: string[];
  published?: PageDate;
} | null> {
  try {
    const [{ parseHTML }, { Readability }] = await Promise.all([
      import("linkedom"),
      import("@mozilla/readability"),
    ]);
    const { document } = parseHTML(html);
    const media: FetchedMedia[] = [];
    // Readability resolves relative links against the DOM's own location, which for a parsed string
    // is not the page. Image links are made absolute here, against the page, before it runs.
    const absolute = (v: string) => {
      try {
        return new URL(v, url).toString();
      } catch {
        return v;
      }
    };
    for (const img of document.querySelectorAll("img")) {
      for (const a of ["src", "data-src"]) {
        const v = img.getAttribute(a);
        if (v && !v.startsWith("data:")) img.setAttribute(a, absolute(v));
      }
      for (const a of ["srcset", "data-srcset"]) {
        const v = img.getAttribute(a);
        if (v)
          img.setAttribute(
            a,
            v
              .split(",")
              .map((c) => {
                const [u, ...rest] = c.trim().split(/\s+/);
                return u ? [absolute(u), ...rest].join(" ") : c;
              })
              .join(", "),
          );
      }
    }
    for (const prop of ["og:image", "og:image:secure_url", "twitter:image"]) {
      const meta = document.querySelector(`meta[property="${prop}"], meta[name="${prop}"]`);
      const lead = cleanMediaUrl(meta?.getAttribute("content") ?? "", url);
      if (lead && !looksDecorative(lead)) media.push({ url: lead, kind: "lead" });
    }
    // Readability rewrites the document it is given, so anything needed from the source page has
    // to be read first.
    const heading =
      document.querySelector("h1")?.textContent?.replace(/\s+/g, " ").trim() ||
      document.querySelector("title")?.textContent?.replace(/\s+/g, " ").trim() ||
      "";
    const published = statedDate(document, url);
    const article = new Readability(document).parse();
    if (!article) return null;

    // A real article has paragraphs. A navigation list, a category index or a redirect stub has
    // text but almost no `<p>` elements, and returning it would replace the headline posts the page
    // actually contains - so it counts as "nothing found" and the caller keeps its anchor fallback.
    const content = article.content ?? "";
    if ((content.match(/<p[\s>]/gi)?.length ?? 0) < MIN_PARAGRAPHS) return null;

    const body = parseHTML(content).document;
    // The headline leads, the way an RSS item is stored - a dispatch that begins with it reads
    // better in the archive and gives the extractor a free signal. It is taken from the source
    // page rather than from Readability's `title`, which is usually `<title>` or og:title and on a
    // news site is more often the site's name than the story's.
    // Blocks come from the markup, not textContent: Readability's text flattens block elements
    // together, and the archive reads better with the original paragraph breaks.
    // Readability turns an <h1> that differs from the <title> into a subheading: said once is enough.
    const blocks = blocksOf(body).filter((b) => b !== heading);
    const text = [heading, ...articleParagraphs(blocks, MIN_CHARS)].filter(Boolean).join("\n\n");
    if (text.length < MIN_CHARS) return null;

    for (const img of body.querySelectorAll("img")) {
      let src = img.getAttribute("src") ?? "";
      if (!src || src.startsWith("data:"))
        src =
          img.getAttribute("data-src") ||
          largestSrcset(img.getAttribute("srcset") || img.getAttribute("data-srcset") || "") ||
          "";
      const w = Number(img.getAttribute("width"));
      const h = Number(img.getAttribute("height"));
      const inline = cleanMediaUrl(src, url);
      if (
        inline &&
        !looksDecorative(inline, {
          ...(w > 0 ? { width: w } : {}),
          ...(h > 0 ? { height: h } : {}),
          cls: img.getAttribute("class") ?? "",
        })
      )
        media.push({ url: inline, kind: "inline" });
    }

    return {
      text: text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) : text,
      media: dedupeMedia(media),
      links: [...body.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? ""),
      ...(published ? { published } : {}),
    };
  } catch {
    // A parser crash must fail the one link it belongs to, never the source that contains it.
    return null;
  }
}
