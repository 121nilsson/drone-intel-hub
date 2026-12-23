import { semanticKeyFor } from "@/entities/normalization/semantic";
import { consensus, figureSpan, type FigureSpan, type SpanEnd } from "./consensus";
import { heldBackText } from "./headline-figure";
import { attributeSemantic } from "./spec-engine";
import { SPEC_GROUPS, specGroupOf, type SpecGroupId } from "./spec-groups";
import { keyWords } from "./spec-key-healing";
import type { Drone, SpecAttribute } from "./types";

/**
 * The attribute table read by measure: "range", "max_range" and "range_max" are one measure, and
 * what its figures run from and to is only true over all of its keys. Pure.
 */

/** A key as one measure uses it. The same key can stand for another measure on other systems. */
export interface MeasureKey {
  key: string;
  label: string;
  discoveredBy: SpecAttribute["discoveredBy"];
  /** Systems where the key stands for this measure. */
  systems: number;
  /** Systems that hold the key at all: what a rename or a drop changes. */
  everywhere: number;
  /** Mapped here by the system, so the mapping can be taken back. */
  auto: boolean;
  scope?: string;
  /** Why the key does not look like this measure (mappingDoubt). */
  doubt?: string;
}

export interface MeasureEnd extends SpanEnd {
  id: string;
  name: string;
}

export interface Measure {
  semantic: string;
  /** What its systems call it most often. */
  label: string;
  group: SpecGroupId;
  systems: number;
  span?: FigureSpan;
  lowest?: MeasureEnd;
  highest?: MeasureEnd;
  /** The span in words, or what a text attribute holds instead. */
  value: string;
  keys: MeasureKey[];
}

/** Words that say how a figure was taken, not what it is of: sharing one is no evidence. */
const NEUTRAL = new Set(
  "max min time total number count rate average nominal value level quantity unit system hour".split(
    " ",
  ),
);
/** Words for the same thing in a key and in a measure's id. */
const SAME: Record<string, string> = {
  mass: "weight",
  radius: "range",
  distance: "range",
  velocity: "speed",
  duration: "endurance",
};
const telling = (words: readonly string[]) =>
  words.map((w) => SAME[w] ?? w).filter((w) => !NEUTRAL.has(w));

/**
 * Why a key does not look like the measure it is filed under, from the key's own words; undefined
 * when nothing speaks against it. Most mappings are read from the key, but some come from the label
 * or a model, and a label can mislead: "development_time" is labelled "Design-to-first-flight time"
 * and lands among flight times. A key of neutral words only ("quantity") names nothing, so it
 * contradicts nothing.
 */
export function mappingDoubt(key: string, semantic: string): string | undefined {
  if (semantic === key) return undefined;
  const words = keyWords(key);
  const of = keyWords(semantic);
  if (words.includes("min") && !of.includes("min")) return "the key says minimum";
  if (words.includes("max") && of.includes("min")) return "the key says maximum";
  // The rules reach the measure from the key itself ("mtow", "loa"), with no label to lean on.
  const alone = words.join(" ");
  if (semanticKeyFor(key) === semantic || semanticKeyFor(key, alone) === semantic) return undefined;
  const own = telling(words);
  const measure = new Set(telling(of));
  if (!own.length || own.some((w) => measure.has(w))) return undefined;
  return `“${own.join(" ")}” is not a word for this measure`;
}

const GROUP_ORDER: readonly { id: SpecGroupId; label: string }[] = [
  ...SPEC_GROUPS.map(({ id, label }) => ({ id, label })),
  { id: "other", label: "Programme and other" },
];

const spanWords = ({ text }: FigureSpan) =>
  text.min === text.max ? text.min : `${text.min} to ${text.max}`;

/** A text attribute has no span: the one value its systems share, or how many there are. */
function textValues(systems: readonly (readonly SpecAttribute[])[]): string {
  const values = new Set(
    systems.map(([first]) => {
      const { display } = consensus(first!);
      return (display === "unit unknown" && heldBackText(first!)) || display;
    }),
  );
  return values.size === 1 ? [...values][0]! : `${values.size} different values`;
}

interface Gathered {
  systems: Map<string, SpecAttribute[]>;
  labels: Map<string, number>;
  keys: Map<string, { ids: Set<string>; auto: boolean; scope?: string }>;
}

/** What a key is over the whole catalogue, whichever measure it stands for. */
interface KeyTotal {
  first: SpecAttribute;
  seeded: boolean;
  ids: Set<string>;
}

/** Every measure the catalogue holds, most systems first. */
export function measures(drones: Drone[]): Measure[] {
  const by = new Map<string, Gathered>();
  const byKey = new Map<string, KeyTotal>();
  for (const d of drones)
    for (const s of d.specs) {
      const semantic = attributeSemantic(s);
      let m = by.get(semantic);
      if (!m) by.set(semantic, (m = { systems: new Map(), labels: new Map(), keys: new Map() }));
      const rows = m.systems.get(d.id) ?? [];
      // A scoped row is a narrower figure: it speaks for the system only when nothing else does.
      if (s.scope) rows.push(s);
      else rows.unshift(s);
      m.systems.set(d.id, rows);
      m.labels.set(s.label, (m.labels.get(s.label) ?? 0) + 1);
      const k = m.keys.get(s.key) ?? { ids: new Set<string>(), auto: false };
      k.ids.add(d.id);
      k.auto ||= !!s.semanticAuto;
      if (s.scope) k.scope = s.scope;
      m.keys.set(s.key, k);
      const total = byKey.get(s.key) ?? { first: s, seeded: false, ids: new Set<string>() };
      total.seeded ||= s.discoveredBy === "seed";
      total.ids.add(d.id);
      byKey.set(s.key, total);
    }
  const names = new Map(drones.map((d) => [d.id, d.name]));
  return [...by]
    .map(([semantic, m]): Measure => {
      const ids = [...m.systems.keys()];
      const systems = [...m.systems.values()];
      const span = figureSpan(systems);
      const end = (e: SpanEnd): MeasureEnd => {
        const id = ids[e.system]!;
        return { ...e, id, name: names.get(id) ?? id };
      };
      return {
        semantic,
        label: [...m.labels].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0],
        group: specGroupOf(semantic),
        systems: systems.length,
        ...(span ? { span, lowest: end(span.lowest), highest: end(span.highest) } : {}),
        value: span ? spanWords(span) : textValues(systems),
        keys: [...m.keys]
          .map(([key, k]): MeasureKey => {
            const all = byKey.get(key)!;
            const doubt = mappingDoubt(key, semantic);
            return {
              key,
              label: all.first.label,
              discoveredBy: all.seeded ? "seed" : all.first.discoveredBy,
              systems: k.ids.size,
              everywhere: all.ids.size,
              auto: k.auto,
              ...(k.scope ? { scope: k.scope } : {}),
              ...(doubt ? { doubt } : {}),
            };
          })
          .sort((a, b) => b.systems - a.systems || a.key.localeCompare(b.key)),
      };
    })
    .sort((a, b) => b.systems - a.systems || a.label.localeCompare(b.label));
}

/** Measures under the headings a dossier uses, in the order they come; empty headings are left out. */
export const measureSections = (rows: readonly Measure[]) =>
  GROUP_ORDER.map((g) => ({ ...g, rows: rows.filter((m) => m.group === g.id) })).filter(
    (g) => g.rows.length > 0,
  );
