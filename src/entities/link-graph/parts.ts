import { componentKey } from "@/entities/drone/component-key";
import {
  DESIGNATION,
  isAirframeFeature,
  isNamedPart,
  systemNameKeys,
} from "@/entities/drone/named-part";
import { saysEarlier } from "@/entities/drone/earlier-use";
import { phoneticKey } from "@/entities/drone/name-key";
import { readingsOf, reportsOf } from "@/entities/drone/observation-sources";
import type { Drone, SupplyComponent } from "@/entities/drone/types";
import { organisationNames } from "./organisations";
import { familyOf, type FamilyName } from "./part-families";
import { namesAny, type NamesSystem } from "./quote";
import type { LinkReport } from "./types";

/** One part as one node, with what each system's reports say about it. */
export interface PartNode {
  id: string;
  key: string;
  label: string;
  aliases: string[];
  /** Folded name of the maker its reports state; empty when none does. */
  maker: string;
  makerNames: string[];
  systems: Map<string, LinkReport[]>;
  /** Reports that state the maker, with whether their quote names the part and the maker. */
  madeBy: LinkReport[];
  family?: FamilyName;
}

const nameOf = (c: SupplyComponent) => (c.model?.trim() ? `${c.part} (${c.model})` : c.part);
/**
 * What a quote may call the part: its model, a designation in its name, or the name itself. In
 * "Geran-2 engine" the designation is the system's, and a quote about the Geran-2 names no engine.
 */
const partNames = (c: SupplyComponent, systemKeys: ReadonlySet<string>) => [
  ...[c.model ?? "", ...(c.part.match(DESIGNATION) ?? [])].filter(
    (n) => n.trim() && !systemKeys.has(phoneticKey(n)),
  ),
  c.part,
];

const mostWritten = (labels: readonly string[]): string => {
  const n = new Map<string, number>();
  for (const l of labels) n.set(l, (n.get(l) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]![0];
};

/**
 * The parts of a catalogue. Two systems share a node only when their reports name one model or
 * designation and the same maker, or both name none:
 *
 * - A part nobody names ("antenna", even two of one maker's) is its system's own.
 * - On one system a reading without a maker is of the one maker stated there. Between systems the
 *   maker is never carried over: "X100" of Alpha on one says nothing of who made the X100 on another.
 */
export function* partNodes(
  drones: readonly Drone[],
  usableMaker: (name: string | undefined) => string,
  namesSystem: NamesSystem,
): Generator<void, PartNode[]> {
  const systemKeys = systemNameKeys(drones);
  const nodes = new Map<string, PartNode & { labels: string[] }>();
  for (const d of drones) {
    yield;
    const rows = (d.components ?? []).filter((c) => !isAirframeFeature(c)).map(readingsOf);
    const counted = new Set(rows.flatMap(reportsOf));
    const byKey = new Map<string, SupplyComponent[]>();
    for (const c of rows.flat()) {
      const key = componentKey(c);
      if (key) byKey.set(key, [...(byKey.get(key) ?? []), c]);
    }
    for (const [key, readings] of byKey) {
      const makers = new Set(readings.map((c) => usableMaker(c.manufacturer)).filter(Boolean));
      const only = makers.size === 1 ? [...makers][0]! : "";
      // Its maker does not name a part: `isNamedPart` would say it does.
      const shared = readings.some((c) =>
        isNamedPart({ ...c, manufacturer: undefined }, systemKeys),
      );
      for (const c of readings) {
        const maker = usableMaker(c.manufacturer) || only;
        const id = `part:${key}${maker ? `~${maker}` : ""}${shared ? "" : `@${d.id}`}`;
        let node = nodes.get(id);
        if (!node) {
          node = {
            id,
            key,
            label: "",
            aliases: [],
            maker,
            makerNames: [],
            systems: new Map(),
            madeBy: [],
            labels: [],
          };
          nodes.set(id, node);
        }
        node.labels.push(nameOf(c));
        const text = c.evidence?.trim();
        const namesPart = !!text && namesAny(text, partNames(c, systemKeys));
        const post = {
          ...(text ? { text } : {}),
          textKind: text ? ("quote" as const) : ("none" as const),
          ...(c.sourceId ? { sourceId: c.sourceId } : {}),
        };
        const reports = node.systems.get(d.id) ?? [];
        node.systems.set(d.id, reports);
        if (counted.has(c))
          reports.push({
            ...post,
            ...(saysEarlier(c.part, text) ? { earlier: true as const } : {}),
            names: { from: !!text && namesSystem(text, d), to: namesPart },
          });
        if (usableMaker(c.manufacturer)) {
          node.makerNames.push(c.manufacturer.trim());
          node.madeBy.push({
            ...post,
            names: {
              from: namesPart,
              to: !!text && namesAny(text, organisationNames(c.manufacturer)),
            },
          });
        }
      }
    }
  }
  return [...nodes.values()].map(({ labels, ...node }) => {
    const label = mostWritten(labels);
    const family = familyOf({ part: label }, systemKeys);
    return {
      ...node,
      label,
      aliases: [...new Set(labels)].filter((l) => l !== label).sort(),
      ...(family ? { family } : {}),
    };
  });
}

/** Two makers known to differ: a name they share groups nothing. */
export const makersDiffer = (nodes: readonly PartNode[]): boolean =>
  new Set(nodes.map((n) => n.maker).filter(Boolean)).size > 1;
