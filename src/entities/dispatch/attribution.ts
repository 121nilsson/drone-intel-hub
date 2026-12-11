import { phoneticKey } from "@/entities/drone/name-key";
import { extractCitations, sourceKeys } from "@/entities/source/discovery";
import { outletKey } from "@/entities/source/outlet-record";
import { alt } from "@/shared/lexicons";

/**
 * The outlets a post says its content comes from. A post that reads "according to Rybar", "по данным
 * Рыбаря" or "за даними Рибаря", or that links t.me/rybar, is an echo of Rybar however it is
 * reworded or translated, and a hash of its text will never show that. Two outlets that both relay
 * one origin are one witness (entities/drone/verification-sources.ts).
 *
 * Deterministic and pure: cue phrases come from the per-language lexicons, a name is what follows a
 * cue, and an origin is a key in the same space as `outletKey`, so "the outlet this post cites" and
 * "an outlet we monitor" compare equal when they are the same name. No model is asked.
 */

/** Most origins one post carries. A post that cites more is a digest, not a relay. */
export const MAX_ORIGINS = 3;

/** How a cited name, handle or host resolves to the outlet we monitor, when we monitor it. */
export interface OriginResolver {
  /** Telegram handle (lower case, no "@") to the monitored outlet's key. */
  byHandle: ReadonlyMap<string, string>;
  /** Host (no "www.") to the monitored outlet's key. */
  byHost: ReadonlyMap<string, string>;
  /** Outlet key to the name to show for it. */
  names: ReadonlyMap<string, string>;
}

/** Builds the resolver from the monitored sources: what their handle or URL answers to. */
export function buildOriginResolver(
  sources: readonly { name: string; platform: string; handle: string }[],
): OriginResolver {
  const byHandle = new Map<string, string>();
  const byHost = new Map<string, string>();
  const names = new Map<string, string>();
  for (const s of sources) {
    const key = outletKey(s.name);
    if (!key) continue;
    if (!names.has(key)) names.set(key, s.name);
    for (const k of sourceKeys(s as Parameters<typeof sourceKeys>[0])) {
      if (k.startsWith("tg:")) byHandle.set(k.slice(3), key);
      else byHost.set(k, key);
    }
  }
  return { byHandle, byHost, names };
}

// Case endings of Russian and Ukrainian nouns, so "Рыбаря" and "Рыбарь" are one name. Stripped once,
// and only when at least three letters remain.
const CYR_ENDING =
  /(?:ами|ями|ого|ому|ими|ем|ом|ой|ей|ою|ею|ів|ов|ев|ам|ям|ах|ях|им|ої|ій|ы|и|а|я|у|ю|е|о|і|ь|й)$/u;
const stemWord = (w: string) => {
  if (!/\p{Script=Cyrillic}/u.test(w)) return w;
  const s = w.replace(CYR_ENDING, "");
  return s.length >= 3 ? s : w;
};

/** The key of a cited name: the outlet key a monitored source of that name would have. */
export function originKeyOfName(name: string): string {
  const words = name
    .replace(/^@/, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map(stemWord);
  return phoneticKey(words.join(" "));
}

/** A host's own label: "en.defence-ua.com" is "defence-ua", "mil.in.ua" is "mil". */
function hostLabel(host: string): string {
  const parts = host.replace(/^www\./, "").split(".");
  if (parts.length > 1) parts.pop();
  while (parts.length > 1 && /^(?:co|com|org|net|gov|ac|in|edu)$/.test(parts[parts.length - 1]!))
    parts.pop();
  return parts[parts.length - 1] ?? host;
}

const keyOfHandle = (handle: string, r: OriginResolver | undefined) =>
  r?.byHandle.get(handle.toLowerCase()) ?? originKeyOfName(handle);
const keyOfHost = (host: string, r: OriginResolver | undefined) =>
  r?.byHost.get(host) ??
  [...(r?.byHost ?? [])].find(([h]) => host.endsWith(`.${h}`) || h.endsWith(`.${host}`))?.[1] ??
  originKeyOfName(hostLabel(host));

interface Patterns {
  cue: RegExp;
  generic: RegExp;
}
let patterns: Patterns | undefined;
const get = (): Patterns =>
  (patterns ??= {
    // A cue stands as a whole word, not inside one ("via" in "aviation").
    cue: new RegExp(
      `(?<![\\p{L}\\p{N}])${alt((l) => l.attribution.cues)}(?![\\p{L}\\p{N}])`,
      "giu",
    ),
    generic: new RegExp(`^${alt((l) => l.attribution.generic)}$`, "iu"),
  });

const NAME_WORD = "\\p{Lu}[\\p{L}\\p{N}_'’-]*";
// "Defense Express", "Рыбаря", "Мілітарного": capitalised words, at most four.
const NAME_AFTER_CUE = new RegExp(`^(?<name>${NAME_WORD}(?:[ \\t]+${NAME_WORD}){0,3})`, "u");
const QUOTED = /^[«"“„'‘]\s*([^»"”“'’\n]{2,50}?)\s*[»"”'’]/u;
const HANDLE = /^@([A-Za-z][A-Za-z0-9_]{3,31})(?![A-Za-z0-9_])/;
const TME = /^(?:https?:\/\/)?(?:t|telegram)\.me\/(?:s\/)?([A-Za-z][A-Za-z0-9_]{3,31})/i;
const URL_AT = /^(?:https?:\/\/)?(?:www\.)?([a-z0-9][a-z0-9.-]*\.[a-z]{2,})(?:[/?#]\S*)?/i;
const LEAD = /^[\s:,\-–—]*(?:(?:the|an?)\s+)?/iu;

/** Where a post was seen is not who said it: "via Telegram" names no outlet. */
const PLATFORM =
  /^(?:telegram|twitter|x|facebook|youtube|instagram|tiktok|whatsapp|reddit|bluesky|rumble|vk|google|signal)$/iu;

type Cited =
  | { kind: "handle"; value: string }
  | { kind: "host"; value: string }
  | { kind: "name"; value: string };

/** The name, handle or host that stands right after a cue, if there is one. */
function citedAfter(tail: string, generic: RegExp): Cited | undefined {
  const t = tail.replace(LEAD, "");
  const tme = TME.exec(t);
  if (tme) return { kind: "handle", value: tme[1]! };
  const handle = HANDLE.exec(t);
  if (handle) return { kind: "handle", value: handle[1]! };
  const url = URL_AT.exec(t);
  if (url) return { kind: "host", value: url[1]!.toLowerCase().replace(/^www\./, "") };
  const quoted = QUOTED.exec(t);
  if (quoted) return generic.test(quoted[1]!) ? undefined : { kind: "name", value: quoted[1]! };
  const m = NAME_AFTER_CUE.exec(t);
  if (!m) return undefined;
  const name = m.groups!["name"]!.replace(/[-'’]+$/, "");
  const words = name.split(/\s+/);
  // "Ukrainian officials", "Ministry of Defense": the capital letter belongs to a role, not an outlet.
  const next = /^\s+([\p{L}]+)/u.exec(t.slice(m[0].length))?.[1];
  if (PLATFORM.test(name) || generic.test(name) || generic.test(words[0]!)) return undefined;
  if (next && generic.test(next)) return undefined;
  return { kind: "name", value: name };
}

/**
 * The outlets `text` attributes its content to, as keys in outlet-key space, at most
 * {@link MAX_ORIGINS}, in order of appearance. `own` is the post's own outlet (a name, a source
 * string or a key); a post never attributes to itself. Without a resolver a handle or host that
 * differs from the outlet's name is keyed by its own spelling.
 */
export function attributedOrigins(text: string, own: string, resolver?: OriginResolver): string[] {
  if (!text) return [];
  // A stored post can lack its outlet name; it then has no own outlet to exclude.
  const name = typeof own === "string" ? own : "";
  const mine = new Set([outletKey(name), originKeyOfName(name.split(" · ")[0] ?? name)]);
  const out: string[] = [];
  const add = (key: string) => {
    if (key && !mine.has(key) && !out.includes(key)) out.push(key);
  };
  const { cue, generic } = get();
  const found: { at: number; key: string }[] = [];

  cue.lastIndex = 0;
  for (const m of text.matchAll(cue)) {
    const at = (m.index ?? 0) + m[0].length;
    const cited = citedAfter(text.slice(at, at + 120), generic);
    if (!cited) continue;
    const key =
      cited.kind === "handle"
        ? keyOfHandle(cited.value, resolver)
        : cited.kind === "host"
          ? keyOfHost(cited.value, resolver)
          : (resolver?.byHandle.get(cited.value.toLowerCase()) ?? originKeyOfName(cited.value));
    found.push({ at: m.index ?? 0, key });
  }

  // Links need no cue: a post that links t.me/rybar or an outlet's article took it from there.
  const links = extractCitations(text, { telegram: false });
  for (const h of links.channels)
    found.push({ at: text.toLowerCase().indexOf(h), key: keyOfHandle(h, resolver) });
  for (const h of links.hosts)
    found.push({ at: text.toLowerCase().indexOf(h), key: keyOfHost(h, resolver) });

  found.sort((a, b) => a.at - b.at);
  for (const f of found) add(f.key);
  return out.slice(0, MAX_ORIGINS);
}
