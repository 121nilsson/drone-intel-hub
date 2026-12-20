import { mentionsName } from "./name-key";
import { fold } from "./verification-evidence";

/**
 * Where in a post each system is written about: the region rule of the two-step extraction plan
 * (docs/plans/two-step-extraction.md). Pure, no model.
 *
 * A system's region is each sentence that names it, plus the sentences after it up to the first
 * that names another listed system, a boundary (the end of the post's own text before its image
 * text), or MENTION_CAP characters. A sentence that names two systems, and a sentence two regions
 * reach, belongs to both and is marked shared.
 *
 * Written apart from the verifier's antecedent logic on purpose: if the extractor scoped its
 * reading with the verifier's own sentence rule, every figure it filed would pass the verifier's
 * antecedent path by construction, and the two would make the same mistakes together.
 */

/** A system as the rule sees it: the name it is filed under and every name it is written as. */
export interface RegionSystem {
  name: string;
  names: readonly string[];
}

export interface TextSpan {
  start: number;
  end: number;
}

export interface RegionPiece extends TextSpan {
  /** Some other system's region covers this piece too. */
  shared: boolean;
}

/** How far one mention reaches, in characters from its sentence's start. */
export const MENTION_CAP = 4000;

/** Sentences and lines: a line break, or `.`, `!` or `?` before whitespace, ends one. */
export function sentenceSpans(text: string): TextSpan[] {
  const out: TextSpan[] = [];
  let start = 0;
  const push = (end: number) => {
    if (text.slice(start, end).trim()) out.push({ start, end });
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "\n") {
      push(i);
      start = i + 1;
    } else if (".!?".includes(c) && (i + 1 >= text.length || /\s/.test(text[i + 1]!))) {
      push(i + 1);
      start = i + 1;
    }
  }
  push(text.length);
  return out;
}

/** Every listed system's region in `text`, keyed by its name. `boundaries` are offsets no region crosses. */
export function systemRegions(
  text: string,
  systems: readonly RegionSystem[],
  boundaries: readonly number[] = [],
): Map<string, RegionPiece[]> {
  const sentences = sentenceSpans(text);
  const named = sentences.map(
    (s) =>
      new Set(
        systems
          .filter((sys) =>
            sys.names.some((n) => n.trim() && mentionsName(text.slice(s.start, s.end), n)),
          )
          .map((sys) => sys.name),
      ),
  );
  const segment = (at: number) => boundaries.filter((b) => b <= at).length;
  const owners = sentences.map(() => new Set<string>());
  for (const { name } of systems)
    sentences.forEach((s, i) => {
      if (!named[i]!.has(name)) return;
      owners[i]!.add(name);
      const seg = segment(s.start);
      for (let j = i + 1; j < sentences.length; j++) {
        const t = sentences[j]!;
        if (segment(t.start) !== seg || named[j]!.size > 0) break;
        if (t.end - s.start > MENTION_CAP) break;
        owners[j]!.add(name);
      }
    });
  const regions = new Map<string, RegionPiece[]>(systems.map((s) => [s.name, []]));
  sentences.forEach((s, i) => {
    const shared = owners[i]!.size > 1;
    for (const name of owners[i]!) {
      const pieces = regions.get(name)!;
      const last = pieces.at(-1);
      if (last && last.shared === shared && /^\s*$/.test(text.slice(last.end, s.start)))
        last.end = s.end;
      else pieces.push({ start: s.start, end: s.end, shared });
    }
  });
  return regions;
}

/** One character (a surrogate pair whole) and the combining marks after it. */
const CLUSTER = /[\s\S]\p{M}*/uy;

/** `text` folded as `fold` does it, with the offset in `text` of every folded code unit. */
function foldWithOffsets(text: string): { folded: string; at: number[] } {
  let folded = "";
  const at: number[] = [];
  for (let i = 0; i < text.length;) {
    // A character with the combining marks after it, normalized together as `fold` does
    // (и with a combining breve is й).
    CLUSTER.lastIndex = i;
    const ch = CLUSTER.exec(text)![0];
    let f = ch.normalize("NFKC").toLowerCase();
    if (/^\s+$/.test(f)) f = " ";
    if (!(f === " " && (folded === "" || folded.endsWith(" ")))) {
      folded += f;
      for (let k = 0; k < f.length; k++) at.push(i);
    }
    i += ch.length;
  }
  return { folded, at };
}

/** Every place `quote` stands in `text`, matched the way the evidence brake and verifier match. */
export function quoteSpans(text: string, quote: string): TextSpan[] {
  const q = fold(quote);
  if (!q) return [];
  const { folded, at } = foldWithOffsets(text);
  const out: TextSpan[] = [];
  for (let i = folded.indexOf(q); i >= 0; i = folded.indexOf(q, i + 1))
    out.push({ start: at[i]!, end: at[i + q.length - 1]! + 1 });
  return out;
}

/**
 * The systems whose region holds a quote: every region that overlaps one of the places it stands.
 * Empty when the quote stands in no region or not in the text at all.
 */
export function systemsHolding(
  regions: ReadonlyMap<string, readonly RegionPiece[]>,
  spans: readonly TextSpan[],
): { systems: Set<string>; shared: boolean } {
  const systems = new Set<string>();
  let shared = false;
  for (const [name, pieces] of regions)
    for (const p of pieces)
      if (spans.some((s) => s.start < p.end && s.end > p.start)) {
        systems.add(name);
        shared ||= p.shared;
      }
  return { systems, shared };
}
