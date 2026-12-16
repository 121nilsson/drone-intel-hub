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
  return spans
    .map(({ start, end }) => {
      // Keep an excerpt boundary from splitting a UTF-16 surrogate pair.
      if (text.charCodeAt(start) >= 0xdc00 && text.charCodeAt(start) <= 0xdfff) start++;
      if (text.charCodeAt(end - 1) >= 0xd800 && text.charCodeAt(end - 1) <= 0xdbff) end--;
      return text.slice(start, end);
    })
    .join(GAP);
}
