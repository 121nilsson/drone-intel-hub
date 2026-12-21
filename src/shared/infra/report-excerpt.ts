import { mentionsName } from "@/entities/drone/name-key";

// Secondary calls share a smaller report budget than the initial reading. Keep
// omissions visible so text from distant paragraphs cannot read as one sentence.
const LIMIT = 12_000;
const GAP = "\n[… excerpt omitted …]\n";
/** Narrower than this a window no longer holds the sentence around its figure. */
const MIN_WINDOW = 400;

/**
 * An excerpt around every anchor, or undefined when one cannot be placed for certain: an anchor
 * that is blank, missing from the text, or found more than once as a whole word. A caller then
 * sends its whole reading span, because a window around the wrong match, or no window at all,
 * hides the passage the call exists to read ("120 км" for a value given as "120 km").
 */
export function anchoredExcerpt(text: string, anchors: readonly string[]): string | undefined {
  if (text.length <= LIMIT) return text;
  if (!anchors.length) return undefined;
  const hits = new Set<number>();
  for (const anchor of anchors) {
    const at = onlyWholeMatch(text, anchor.trim());
    if (at === undefined) return undefined;
    hits.add(at);
  }
  return excerptAround(text, [...hits]);
}

const WORD = /[\p{L}\p{N}]/u;

/** The one place `literal` occurs as a whole word, or undefined when it is absent or repeated. */
function onlyWholeMatch(text: string, literal: string): number | undefined {
  if (!literal) return undefined;
  let found: number | undefined;
  for (let at = text.indexOf(literal); at >= 0; at = text.indexOf(literal, at + 1)) {
    const before = text[at - 1] ?? "";
    const after = text[at + literal.length] ?? "";
    if (WORD.test(literal[0]!) && WORD.test(before)) continue;
    if (WORD.test(literal.at(-1)!) && WORD.test(after)) continue;
    if (found !== undefined) return undefined;
    found = at;
  }
  return found;
}

function excerptAround(text: string, positions: number[]): string | undefined {
  const anchors = positions.sort((a, b) => a - b);
  const width = Math.floor((LIMIT - GAP.length * (anchors.length - 1)) / anchors.length);
  if (width < MIN_WINDOW) return undefined;
  const spans: { start: number; end: number }[] = [];
  for (const anchor of anchors) {
    const start = Math.max(0, Math.min(text.length - width, anchor - Math.floor(width / 2)));
    const last = spans.at(-1);
    if (last && start <= last.end) last.end = start + width;
    else spans.push({ start, end: start + width });
  }
  return spans.map(({ start, end }) => wholeCharacters(text, start, end)).join(GAP);
}

/** `text.slice(start, end)` without half of a UTF-16 surrogate pair at either boundary. */
function wholeCharacters(text: string, start: number, end: number): string {
  if (text.charCodeAt(start) >= 0xdc00 && text.charCodeAt(start) <= 0xdfff) start++;
  if (text.charCodeAt(end - 1) >= 0xd800 && text.charCodeAt(end - 1) <= 0xdbff) end--;
  return text.slice(start, end);
}

/** The start of the report, kept so a reader sees what kind of thing it is about. */
const HEAD = 300;
/** Longest passage taken as one; a post without punctuation would otherwise be a single one. */
const PASSAGE = 500;
/** Mentions placed before the quotes, so a name repeated all through cannot crowd them out. */
const FIRST_MENTIONS = 3;

/**
 * At most `limit` characters of a report, chosen for the question "is this name that system?": its
 * opening, the passages that name one of `names` (in any spelling `mentionsName` reads) each with
 * the passage on either side, and the passages of `quotes`. A report within the limit is returned
 * whole, and so is the start of one that names none of them: there is nothing to centre on.
 */
export function mentionExcerpt(
  text: string,
  names: readonly string[],
  quotes: readonly string[],
  limit: number,
): string {
  if (text.length <= limit) return text;
  const parts = passages(text);
  const named = parts.flatMap((p, i) =>
    names.some((n) => mentionsName(text.slice(p.start, p.end), n)) ? [i] : [],
  );
  if (!named.length) return wholeCharacters(text, 0, limit);
  const quoted = quotes.flatMap((q) => {
    const at = q.trim() ? text.indexOf(q.trim()) : -1;
    return at < 0 ? [] : [parts.findIndex((p) => at < p.end)];
  });
  const kept = new Set<number>();
  let used = 0;
  const take = (i: number) => {
    const p = parts[i];
    if (!p || kept.has(i)) return;
    const cost = p.end - p.start + GAP.length;
    if (used + cost > limit) return;
    kept.add(i);
    used += cost;
  };
  for (let i = 0; i < parts.length && parts[i]!.start < HEAD; i++) take(i);
  for (const i of [...named.slice(0, FIRST_MENTIONS), ...quoted, ...named.slice(FIRST_MENTIONS)])
    // The passage itself first: near the limit it is its neighbours that are left out.
    for (const at of [i, i - 1, i + 1]) take(at);
  let out = "";
  let last: number | undefined;
  for (const i of [...kept].sort((a, b) => a - b)) {
    if (last !== undefined && i !== last + 1) out += GAP;
    out += wholeCharacters(text, parts[i]!.start, parts[i]!.end);
    last = i;
  }
  return out;
}

/** The text cut at sentence ends and line breaks, and at a space where a passage runs too long. */
function passages(text: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let start = 0;
  const push = (end: number) => {
    while (end - start > PASSAGE) {
      const space = text.lastIndexOf(" ", start + PASSAGE);
      const cut = space > start ? space + 1 : start + PASSAGE;
      out.push({ start, end: cut });
      start = cut;
    }
    if (end > start) out.push({ start, end });
    start = end;
  };
  for (const m of text.matchAll(/[.!?…]+\s+|\n+/g)) push(m.index + m[0].length);
  push(text.length);
  return out;
}
