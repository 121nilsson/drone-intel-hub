// Secondary calls share a smaller report budget than the initial reading. Keep
// omissions visible so text from distant paragraphs cannot read as one sentence.
const LIMIT = 12_000;
const GAP = "\n[… excerpt omitted …]\n";

export function reportExcerpt(text: string, values: readonly string[] = []): string {
  if (text.length <= LIMIT) return text;
  const hits = new Set<number>();
  for (const value of values) {
    const literal = value.trim();
    if (!literal) continue;
    const at = text.indexOf(literal);
    if (at >= 0) hits.add(at);
  }
  // Without a literal match preserve the opening and closing context.
  const anchors = hits.size ? [...hits].sort((a, b) => a - b) : [0, text.length];
  const width = Math.floor((LIMIT - GAP.length * (anchors.length - 1)) / anchors.length);
  if (width <= 0) return reportExcerpt(text);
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
