import { createServerFn } from "@tanstack/react-start";

/**
 * Quick-paste intake: when the analyst pastes a bare link, the button dereferences it
 * server-side and runs the two-tier pipeline on the article body instead of on the URL
 * string (a URL alone is noise and used to be auto-discarded at low confidence).
 *
 * The article extractor is imported lazily and stays server-only, mirroring
 * source-fetch.functions.ts: linkedom/readability never reach the browser bundle.
 */

/** True when the whole input is one http(s) link — the only URL shape we dereference. */
export const isBareUrl = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());

interface Input {
  url: string;
}

export type IntakeFetchResult = { ok: true; text: string } | { ok: false; error: string };

export const fetchIntakeArticle = createServerFn({ method: "POST" })
  .validator((d: Input) => {
    if (!d || typeof d.url !== "string") throw new Error("Invalid input");
    const url = d.url.trim();
    // Only plain http(s) links. Anything else (schemes, embedded text, control chars)
    // is rejected so the server never fetches a non-URL or an internal scheme.
    if (url.length > 2000 || url.length < 8 || !isBareUrl(url))
      throw new Error("Only bare http(s) links are supported");
    return { url };
  })
  .handler(async ({ data }) => {
    const { fetchIntakeText } = await import("./intake-fetch.server");
    return fetchIntakeText(data);
  });
