import { collapseSizeVariants } from "./same-picture";
import { MAX_MEDIA_PER_POST, type FetchedMedia } from "./types";

/** Longest image link kept. A longer one is a data blob or a tracking tail, not a picture. */
const MAX_URL_CHARS = 2000;

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&quot;": '"',
  "&#39;": "'",
  "&#039;": "'",
  "&lt;": "<",
  "&gt;": ">",
};

const decodeEntities = (s: string) =>
  s.replace(/&(?:amp|quot|#0?39|lt|gt);/g, (m) => ENTITIES[m] ?? m);

/**
 * A link a source wrote, made safe to store: entities decoded, resolved against `base`, https only,
 * no credentials. The fetch guard checks the host later; this only drops what is never an image link.
 */
export function cleanMediaUrl(raw: string, base?: string): string | undefined {
  const text = decodeEntities(raw.trim());
  if (!text || text.length > MAX_URL_CHARS) return undefined;
  let u: URL;
  try {
    u = base ? new URL(text, base) : new URL(text);
  } catch {
    return undefined;
  }
  if (u.protocol !== "https:") return undefined;
  if (u.username || u.password) return undefined;
  const out = u.toString();
  return out.length > MAX_URL_CHARS ? undefined : out;
}

/**
 * One item per picture, in the order first seen, at most `max`. A link repeated is one item, and so
 * are links to one picture in several sizes (`collapseSizeVariants`): only one size is fetched.
 */
export function dedupeMedia(items: FetchedMedia[], max = MAX_MEDIA_PER_POST): FetchedMedia[] {
  return collapseSizeVariants(items).slice(0, max);
}

/** One attribute's value from a tag's markup, matched as a whole name (`src` is not `data-src`). */
export function tagAttr(tag: string, name: string): string | undefined {
  const m = tag.match(new RegExp(`[\\s"'/]${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
  return m ? (m[1] ?? m[2]) : undefined;
}

const DECORATIVE = /(sprite|icon|logo|avatar|emoji|pixel|spacer|tracking|gravatar)/i;
const DECORATIVE_EXT = /\.(svg|gif)(?:$|[?#])/i;

/**
 * Obvious non-content images. The list is short on purpose: a miss costs one fetch that the size
 * check rejects later.
 */
export function looksDecorative(
  url: string,
  attrs: { width?: number; height?: number; alt?: string; cls?: string } = {},
): boolean {
  const { width, height, cls } = attrs;
  if (width !== undefined && width > 0 && width < 96) return true;
  if (height !== undefined && height > 0 && height < 96) return true;
  if (DECORATIVE_EXT.test(url)) return true;
  if (DECORATIVE.test(url)) return true;
  if (cls && DECORATIVE.test(cls)) return true;
  return false;
}
