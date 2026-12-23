import type { RawDispatch } from "@/entities/dispatch/types";
import { claimCounts, claimGrade } from "@/entities/drone/claim-review";
import { isHardwareFigure } from "@/entities/drone/headline-figure";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import type { Drone } from "@/entities/drone/types";
import { NO_SIGNAL_STORED } from "@/entities/source/cadence";
import type { EchoNetwork } from "@/entities/source/echo-network";
import {
  accuracyStandings,
  kindsByOutlet,
  outletAccuracy,
  type OutletAccuracy,
} from "@/entities/source/outlet-accuracy";
import {
  MIN_RECORD,
  NEUTRAL_WEIGHT,
  outletKey,
  outletRecords,
  type OutletRecord,
} from "@/entities/source/outlet-record";
import type { MonitoredSource, SourceKind } from "@/entities/source/types";
import { SOURCE_STATUSES, standingOf, type SourceStatus, type Standing } from "./source-status";
import { NO_POSTS, postsPerWeek, relevantOf, type Counts, type SourceYield } from "./sources-yield";

/** What each monitored source is worth, as the Sources page shows and sorts it. Pure. */

export interface ConfirmedFigures {
  /** Claims, not values: two posts of one source with one figure are two. */
  figures: number;
  /** The systems they are about. */
  systems: number;
}

/**
 * Confirmed figures by the source whose post they were read in. A claim names its post
 * (`sourceId`, "<source id>|<post>"), so one without a post, or of a source since removed, is
 * nobody's here. A figure is what the catalogue calls one (evidence.ts): a range, not a contract.
 */
export function confirmedBySource(
  drones: Iterable<Drone>,
  sources: readonly MonitoredSource[],
): Map<string, ConfirmedFigures> {
  const known = new Set(sources.map((s) => s.id));
  const by = new Map<string, { figures: number; systems: Set<string> }>();
  for (const d of drones) {
    if (d.mergedInto) continue;
    for (const spec of d.specs) {
      let figure: boolean | undefined;
      for (const c of spec.claims) {
        const cut = c.sourceId?.indexOf("|") ?? -1;
        const id = cut > 0 ? c.sourceId!.slice(0, cut) : undefined;
        if (!id || !known.has(id) || !/\d/.test(String(c.value))) continue;
        if (!claimCounts(c) || claimGrade(c) !== "confirmed") continue;
        if (!(figure ??= isHardwareFigure(spec, attributeSemantic(spec)))) break;
        const e = by.get(id) ?? { figures: 0, systems: new Set<string>() };
        e.figures++;
        e.systems.add(d.id);
        by.set(id, e);
      }
    }
  }
  return new Map([...by].map(([id, e]) => [id, { figures: e.figures, systems: e.systems.size }]));
}

export interface SourceWeight {
  /** What triage multiplies a report of this outlet by. */
  value: number;
  /** Too few posts to weigh: the relevance part is neutral. */
  thin: boolean;
  record?: OutletRecord;
  accuracy?: OutletAccuracy;
  /** Other monitored sources that are the same outlet by name, and share the weight. */
  sharedWith: string[];
}

/** The weight of each source's outlet, computed from the same newest posts as triage does. */
export function weightsBySource(
  sources: readonly MonitoredSource[],
  drones: readonly Drone[],
  dispatches: readonly RawDispatch[],
): Map<string, SourceWeight> {
  // Dated by the post, as consensus dates a figure, so a step change reads the same here.
  const publishedAt = new Map(
    dispatches.flatMap((d) => (d.publishedAt ? [[d.id, d.publishedAt] as const] : [])),
  );
  const accuracy = outletAccuracy(drones, { publishedAt });
  const inputs = { accuracy: accuracyStandings(accuracy), kinds: kindsByOutlet(sources) };
  const records = new Map(outletRecords(dispatches, inputs).map((r) => [r.key, r]));
  return new Map(
    sources.map((s) => {
      const key = outletKey(s.name);
      const record = records.get(key);
      const judged = accuracy.get(key);
      return [
        s.id,
        {
          value: record?.weight ?? NEUTRAL_WEIGHT,
          thin: (record?.stored ?? 0) < MIN_RECORD,
          ...(record ? { record } : {}),
          ...(judged ? { accuracy: judged } : {}),
          sharedWith: sources
            .filter((o) => o.id !== s.id && outletKey(o.name) === key)
            .map((o) => `${o.name} (${o.platform})`),
        },
      ];
    }),
  );
}

export interface SourceFacts {
  s: MonitoredSource;
  standing: Standing;
  /** Undefined while its posts are not counted. */
  y: SourceYield | undefined;
  /** Undefined where the counted posts do not cover the period. */
  perWeek: number | undefined;
  /** Many posts, and none of them about drones. */
  noSignal: boolean;
  confirmed: ConfirmedFigures;
  /** Undefined until it is computed. */
  weight: SourceWeight | undefined;
  /** The echo network its outlet is in. */
  echo?: EchoNetwork;
}

const NONE: ConfirmedFigures = { figures: 0, systems: 0 };

export function sourceFacts(input: {
  sources: readonly MonitoredSource[];
  /** Null while they are counted. */
  counts: Counts | null;
  confirmed: ReadonlyMap<string, ConfirmedFigures>;
  /** Null until they are computed. */
  weights: ReadonlyMap<string, SourceWeight> | null;
  networks: readonly EchoNetwork[];
  now?: number;
}): SourceFacts[] {
  const { counts, now = Date.now() } = input;
  return input.sources.map((s) => {
    const y = counts ? (counts.bySource.get(s.id) ?? NO_POSTS) : undefined;
    const key = outletKey(s.name);
    const echo = input.networks.find((n) => n.outlets.includes(key));
    return {
      s,
      y,
      standing: standingOf(s, y, !!counts?.coversRecent, now),
      perWeek: y && counts!.coversRecent ? postsPerWeek(y) : undefined,
      noSignal: !!y && y.analysed + y.queued === 0 && y.stored >= NO_SIGNAL_STORED,
      confirmed: input.confirmed.get(s.id) ?? NONE,
      weight: input.weights?.get(s.id),
      ...(echo ? { echo } : {}),
    };
  });
}

/** A share needs at least this many decided posts; below it the page shows the counts. */
export const MIN_SHARE_POSTS = 5;

export type SortKey =
  "name" | "status" | "last" | "perWeek" | "relevant" | "confirmed" | "weight" | "speaksFor";
export interface Sort {
  key: SortKey;
  direction: "asc" | "desc";
}

const STATUS_ORDER: readonly SourceStatus[] = [...SOURCE_STATUSES, "unknown"];

const VALUE: Record<SortKey, (f: SourceFacts) => string | number | undefined> = {
  name: (f) => f.s.name.toLowerCase(),
  status: (f) => STATUS_ORDER.indexOf(f.standing.status),
  last: (f) => f.y?.lastAt,
  perWeek: (f) => f.perWeek,
  relevant: (f) => {
    const { relevant, decided } = relevantOf(f.y ?? NO_POSTS);
    return decided < MIN_SHARE_POSTS ? undefined : relevant / decided;
  },
  confirmed: (f) => f.confirmed.figures,
  weight: (f) => f.weight?.value,
  speaksFor: (f) => f.s.alignment,
};

/** What has no value comes last whichever way the column is sorted; ties go by name. */
export function sortSources(rows: readonly SourceFacts[], { key, direction }: Sort): SourceFacts[] {
  const value = VALUE[key];
  const sign = direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x !== y) {
      if (x === undefined) return 1;
      if (y === undefined) return -1;
      return (x < y ? -1 : 1) * sign;
    }
    return a.s.name.localeCompare(b.s.name);
  });
}

/** Text starts at A, everything else with the most. */
export const nextSort = (now: Sort, key: SortKey): Sort =>
  now.key === key
    ? { key, direction: now.direction === "asc" ? "desc" : "asc" }
    : { key, direction: ["name", "status", "speaksFor"].includes(key) ? "asc" : "desc" };

/** The filter value for a type or stance nobody has set. */
export const NOT_SET = "not-set";

export interface SourceFilter {
  query: string;
  status?: SourceStatus | undefined;
  kind?: SourceKind | typeof NOT_SET | undefined;
  speaksFor?: string | undefined;
  echo?: boolean | undefined;
}

export function filterSources(rows: readonly SourceFacts[], f: SourceFilter): SourceFacts[] {
  const needle = f.query.trim().toLowerCase();
  return rows.filter(
    ({ s, standing, echo }) =>
      (!needle ||
        `${s.name} ${s.handle} ${s.platform} ${s.domain}`.toLowerCase().includes(needle)) &&
      (!f.status || standing.status === f.status) &&
      (!f.kind || (s.kind ?? NOT_SET) === f.kind) &&
      (!f.speaksFor || (s.alignment ?? NOT_SET) === f.speaksFor) &&
      (!f.echo || !!echo),
  );
}

/** How many sources hold each value, the most common first and "not set" ahead of them all. */
export function valueCounts(
  values: readonly (string | undefined)[],
): { value: string; n: number }[] {
  const n = new Map<string, number>();
  for (const v of values) n.set(v ?? NOT_SET, (n.get(v ?? NOT_SET) ?? 0) + 1);
  return [...n]
    .map(([value, count]) => ({ value, n: count }))
    .sort(
      (a, b) =>
        Number(b.value === NOT_SET) - Number(a.value === NOT_SET) ||
        b.n - a.n ||
        a.value.localeCompare(b.value),
    );
}
