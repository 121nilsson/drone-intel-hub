import { blockedHost, privateName, publicHost } from "@/entities/source/discovery";
import { FETCH_TIMEOUT_MS } from "./fetch-posts";

/**
 * Fetching a URL somebody else wrote. A search result, a link inside a feed item, a link on an
 * index page, a pasted link: none of them is the operator's choice, so none may point the server
 * at its own network. Every hop (the first request and each redirect) is checked before it is
 * requested: a dotted public host name that resolves only to public addresses. Redirects are
 * followed by hand, at most three.
 *
 * Not for operator-configured endpoints (a source URL whose host name is not a public one,
 * X_BRIDGE_BASE, SEARXNG_URL, the AI providers): those are often internal hosts on purpose.
 *
 * Residual risk: the name is resolved here and again by `fetch`, so a DNS answer that changes
 * between the two (rebinding) is not caught.
 */
const MAX_REDIRECTS = 3;
export const MAX_BODY_BYTES = 2_000_000;
/** No project, user or deployment name reaches a page's server. */
const PAGE_USER_AGENT = "Mozilla/5.0 (compatible; research-bot)";

export type UrlCheck = { ok: true; url: URL } | { ok: false; reason: string };

export interface CheckOptions {
  /** Refuse http, credentials and any port but 443 (the search loop). Off keeps old feeds working. */
  httpsOnly?: boolean;
  /** Refuse the not-a-source hosts (social, video, shorteners): meaningful only for a search. */
  blocklist?: boolean;
  /**
   * Take any name that is not a private one, an underscore in it too, and leave it to the address
   * check. For a monitored source, which must not stop for the spelling of its name.
   */
  anyName?: boolean;
}

/** A public dotted host, no credentials; with `httpsOnly`, https on the default port. */
export function checkFetchUrl(
  raw: string,
  opts: CheckOptions = { httpsOnly: true, blocklist: true },
): UrlCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "bad_url" };
  }
  if (opts.httpsOnly) {
    if (url.protocol !== "https:") return { ok: false, reason: "not_https" };
    if (url.port && url.port !== "443") return { ok: false, reason: "private_host" };
  } else if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, reason: "not_https" };
  }
  const host = url.hostname.toLowerCase();
  if (url.username || url.password) return { ok: false, reason: "private_host" };
  if (opts.anyName ? privateName(host) : !publicHost(host))
    return { ok: false, reason: "private_host" };
  if (opts.blocklist && blockedHost(host)) return { ok: false, reason: "blocked_host" };
  return { ok: true, url };
}

/** Loopback, private, link-local, shared, multicast and reserved addresses, v4 and v6. */
export function isPrivateAddress(ip: string): boolean {
  const addr = ip.toLowerCase();
  const mapped = addr.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateAddress(mapped[1]!);
  const v4 = addr.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b, c] = [Number(v4[1]), Number(v4[2]), Number(v4[3])];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      // 192.0.0.0/24 and the documentation net only: the rest of 192.0/16 is public hosting.
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  const g = v6Groups(addr);
  if (!g) return true;
  const [first, second, third] = [g[0]!, g[1]!, g[2]!];
  // A v4 address written inside a v6 one (compatible, mapped in hex, NAT64) is refused outright: it
  // is never how a public site is published, and decoding it is one more thing to get wrong.
  return (
    // 0::/16 holds ::, ::1 and every v4-compatible and mapped address, and no public site.
    first === 0 ||
    (first === 0x64 && second === 0xff9b) ||
    (first & 0xfe00) === 0xfc00 ||
    // fe80::/10 is link-local and fec0::/10 site-local; ff00::/8 is multicast.
    first >= 0xfe80 ||
    // 6to4 routes to the v4 address in its second and third group.
    (first === 0x2002 &&
      isPrivateAddress([second >> 8, second & 255, third >> 8, third & 255].join(".")))
  );
}

/** The eight groups of a v6 address however it is written; undefined for what is not one. */
function v6Groups(addr: string): number[] | undefined {
  if (!addr.includes(":") || !URL.canParse(`http://[${addr}]/`)) return undefined;
  // The URL parser writes every spelling the same way: hex groups, no leading zeros, one "::".
  const [head = "", tail] = new URL(`http://[${addr}]/`).hostname.slice(1, -1).split("::");
  const groups = (part: string | undefined) =>
    part ? part.split(":").map((x) => parseInt(x, 16)) : [];
  const [before, after] = [groups(head), groups(tail)];
  return [...before, ...Array<number>(8 - before.length - after.length).fill(0), ...after];
}

/**
 * Whether every address of a name is public. A lookup that fails throws: it says nothing about the
 * host, and is as often this server's own network. The message starts like the one `fetch` gives for
 * the same fault, which is what the source health rule reads (isUnreachable).
 */
async function lookupPublic(host: string): Promise<boolean> {
  const { lookup } = await import("node:dns/promises");
  let addrs: { address: string }[];
  try {
    addrs = await lookup(host, { all: true });
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    throw new Error(`fetch failed: no address found for ${host}${code ? ` (${code})` : ""}`, {
      cause: e,
    });
  }
  return addrs.length > 0 && addrs.every((a) => !isPrivateAddress(a.address));
}

/** The same with a failed lookup read as "not public", for callers that only drop the URL. */
export async function resolvePublic(host: string): Promise<boolean> {
  try {
    return await lookupPublic(host);
  } catch {
    return false;
  }
}

/** A hop the guard refused, or a redirect it could not follow. `reason` is a short code. */
export class BlockedFetchError extends Error {
  override readonly name = "BlockedFetchError";
  constructor(readonly reason: string) {
    super(`blocked: ${reason}`);
  }
}

export type HostCheck = (host: string) => Promise<boolean>;
export type HttpFetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * `fetch` with every hop checked and redirects followed by hand. Resolves to the response that is
 * not a redirect and the URL it came from; throws BlockedFetchError for a refused hop, and whatever
 * `fetch` throws for a transport failure.
 */
export async function guardedFetch(
  start: string,
  init: RequestInit = {},
  opts: CheckOptions & { isPublic?: HostCheck } = {},
): Promise<{ res: Response; url: string }> {
  const isPublic = opts.isPublic ?? resolvePublic;
  let current = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const check = checkFetchUrl(current, opts);
    if (!check.ok) throw new BlockedFetchError(check.reason);
    if (!(await isPublic(check.url.hostname.toLowerCase())))
      throw new BlockedFetchError("private_host");
    const res = await fetch(current, { ...init, redirect: "manual" });
    if (res.status < 300 || res.status >= 400) return { res, url: current };
    const location = res.headers.get("location");
    if (!location) throw new BlockedFetchError("fetch_failed");
    try {
      current = new URL(location, current).toString();
    } catch {
      throw new BlockedFetchError("bad_url");
    }
  }
  throw new BlockedFetchError("too_many_redirects");
}

let hostCheckOverride: HostCheck | null = null;
/** Test seam: replace the address check of the guards below (null restores it). */
export function setHostCheck(check: HostCheck | null): void {
  hostCheckOverride = check;
}

/** The test seam's check, for a caller that builds its own guardedFetch options. */
export const currentHostCheck = (): HostCheck | null => hostCheckOverride;

/**
 * For a URL taken from third-party content (a feed item's link, a link on an index page, a
 * candidate's host, an analyst's pasted link): http or https, every hop checked.
 */
export const fetchThirdParty: HttpFetch = async (url, init) =>
  (
    await guardedFetch(url, init, {
      httpsOnly: false,
      ...(hostCheckOverride ? { isPublic: hostCheckOverride } : {}),
    })
  ).res;

/**
 * For a monitored source's own handle URL, which the operator or the discovery loop chose. A public
 * host name goes through the guard, so neither its addresses nor where it redirects (the site's
 * choice, not the operator's) can lead inward. Only a private name (`privateName`: a feed container on
 * the compose network, say) is the operator's deliberate choice and is fetched as it is. How any other
 * name is spelled, what it resolves to, or that it does not resolve, never turns the guard off.
 */
export const fetchSourceHandle: HttpFetch = async (url, init) => {
  if (URL.canParse(url) && privateName(new URL(url).hostname)) return fetch(url, init);
  const isPublic = hostCheckOverride ?? lookupPublic;
  return (await guardedFetch(url, init, { httpsOnly: false, anyName: true, isPublic })).res;
};

export type Page = { ok: true; html: string; url: string } | { ok: false; reason: string };

/**
 * Fetch a page the way the open web must be fetched (https only, hops checked), cap the body as a
 * stream, and require a web page.
 */
export async function safeGet(
  start: string,
  isPublic: HostCheck = resolvePublic,
  opts: CheckOptions = { httpsOnly: true, blocklist: true },
): Promise<Page> {
  let r: Response;
  let url: string;
  try {
    ({ res: r, url } = await guardedFetch(
      start,
      {
        headers: { "User-Agent": PAGE_USER_AGENT, Accept: "text/html,application/xhtml+xml" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      },
      { ...opts, isPublic },
    ));
  } catch (e) {
    return { ok: false, reason: e instanceof BlockedFetchError ? e.reason : "fetch_failed" };
  }
  if (!r.ok) return { ok: false, reason: "fetch_failed" };
  const type = r.headers.get("content-type") ?? "";
  if (type && !/html|xml/i.test(type)) return { ok: false, reason: "not_html" };
  if (Number(r.headers.get("content-length") ?? 0) > MAX_BODY_BYTES)
    return { ok: false, reason: "too_large" };
  let html: string | null;
  try {
    html = await readCapped(r);
  } catch {
    // The timeout also covers the body: a site that stalls or hangs up halfway is a page that could
    // not be read. Thrown, it would end the caller's whole run on one page.
    return { ok: false, reason: "fetch_failed" };
  }
  return html === null ? { ok: false, reason: "too_large" } : { ok: true, html, url };
}

export async function readCapped(r: Response): Promise<string | null> {
  if (!r.body) return "";
  const reader = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
