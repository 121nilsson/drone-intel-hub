/**
 * An Atom 1.0 document from notable items. Pure. Every piece of text goes through `xmlText`, which
 * drops the characters XML forbids and escapes the five that matter, so a reason that quotes a post
 * (`]]>`, `<script>`, `&`) is only ever text. No CDATA section is used: there is nothing to close.
 */
import { feedTitle, type NotableItem } from "./notable";

/** Characters XML 1.0 does not allow at all (control characters other than tab, LF, CR). */
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

export function xmlText(s: string): string {
  return s
    .replace(FORBIDDEN, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** `base` without a trailing slash; the caller has validated it as an http(s) origin. */
export function absoluteLink(base: string, path: string): string {
  return `${base.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
}

export function atomFeed(items: readonly NotableItem[], base: string, now: Date): string {
  const updated = items[0] ? items[0].at : now.toISOString();
  const self = absoluteLink(base, "/feed.xml");
  const entries = items.map((i) => {
    const link = absoluteLink(base, i.link);
    return [
      "  <entry>",
      `    <id>${xmlText(`urn:drone-intel-hub:${i.id}`)}</id>`,
      `    <title>${xmlText(feedTitle(i))}</title>`,
      `    <updated>${xmlText(i.at)}</updated>`,
      `    <link href="${xmlText(link)}"/>`,
      `    <category term="${i.class}"/>`,
      `    <summary type="text">${xmlText(i.summary)}</summary>`,
      "  </entry>",
    ].join("\n");
  });
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    "  <id>urn:drone-intel-hub:feed</id>",
    "  <title>DRONE//INT: alerts and decisions</title>",
    `  <updated>${xmlText(updated)}</updated>`,
    `  <link rel="self" href="${xmlText(self)}"/>`,
    `  <link href="${xmlText(absoluteLink(base, "/ledger"))}"/>`,
    ...entries,
    "</feed>",
    "",
  ].join("\n");
}
