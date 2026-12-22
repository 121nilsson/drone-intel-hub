import type { RawDispatch } from "@/entities/dispatch/types";
import { postedAt } from "@/entities/dispatch/post-time";
import { dateTakenBack, reportedOn } from "@/entities/drone/reported-events";
import type { Drone, ReportedEvent } from "@/entities/drone/types";
import { outletKey } from "@/entities/source/outlet-record";
import type { Gazetteer } from "./gazetteer";
import { namesLaunchSite } from "./launch-site";
import { placeOf } from "./place-lookup";
import { foldName } from "./place-name";
import {
  isIncidentKind,
  type Incident,
  type IncidentDraft,
  type IncidentReport,
  type IncidentSystem,
  type IncidentWeapon,
  type PlaceResult,
  type ReadIncident,
} from "./types";
import { joinKindred, precisionRank } from "./join";
import { statedDate, statesAnotherDay } from "./stated-day";
import { systemRole } from "./system-role";
import { weaponsIn } from "./weapon";

/** The incidents, computed from what the extraction and the incident reader filed. Pure. */

/**
 * The event's date, else what its wording says that the stored date leaves out: a weekday, "a day
 * earlier", or a day in a post that carries no date of its own. Not where the analyst took a date
 * back.
 */
function dateOf(d: Drone, e: ReportedEvent): string | undefined {
  if (e.date || !e.dateLabel || dateTakenBack(d, e)) return e.date;
  const s = e.sources.find((o) => o.wording === e.dateLabel) ?? e.sources[0]!;
  return statedDate(e.dateLabel, s.publishedAt, reportedOn(s));
}

/** The events the main extraction filed under a system. Pass the catalogue's view (merged entries). */
export function draftsFromSystems(drones: readonly Drone[]): IncidentDraft[] {
  return drones.flatMap((d) => {
    const names = [d.name, ...(d.aliases ?? [])];
    return (d.reportedEvents ?? []).flatMap((e): IncidentDraft[] => {
      const { kind } = e;
      if (!isIncidentKind(kind) || !e.sources.length) return [];
      const date = dateOf(d, e);
      const role = e.sources.map((s) => systemRole(kind, s.evidence, names)).find(Boolean);
      return [
        {
          kind,
          weapons: weaponsIn(e.sources.map((s) => s.evidence).join("\n")),
          ...(e.place ? { placeText: e.place } : {}),
          ...(e.country ? { country: e.country } : {}),
          ...(date ? { date } : {}),
          ...(e.dateLabel ? { dateLabel: e.dateLabel } : {}),
          systems: [{ id: d.id, name: d.name, ...(role ? { role } : {}) }],
          ...(d.systemClass === "family" ? {} : { single: [d.id] }),
          reports: e.sources.map((s) => ({
            ...(s.sourceId ? { postId: s.sourceId } : {}),
            source: s.source,
            quote: s.evidence,
            reportedOn: reportedOn(s),
            readBy: "extraction" as const,
          })),
        },
      ];
    });
  });
}

/** What the incident reader found in one post. */
export function draftsFromReading(
  post: Pick<RawDispatch, "id" | "sourceName" | "url" | "publishedAt" | "createdAt">,
  items: readonly ReadIncident[],
): IncidentDraft[] {
  return items.map((i) => {
    const day = postedAt(post).slice(0, 10);
    const date = statedDate(i.dateLabel, post.publishedAt, day);
    return {
      kind: i.kind,
      weapons: [i.weapon],
      ...(i.place ? { placeText: i.place } : {}),
      ...(i.launchPlace && !i.place ? { launchOnly: true } : {}),
      ...(i.country ? { country: i.country } : {}),
      ...(date ? { date } : {}),
      ...(i.dateLabel ? { dateLabel: i.dateLabel } : {}),
      systems: [],
      reports: [
        {
          postId: post.id,
          source: `${post.sourceName} · ${post.url}`,
          quote: i.quote,
          reportedOn: day,
          readBy: "incident_reader" as const,
        },
      ],
    };
  });
}

/**
 * "Lancet crews hit tanks" states no place, no country and no time: it says what a system is used
 * for, and stays on the system's own timeline.
 */
const isOccasion = (d: IncidentDraft): boolean =>
  !!(d.placeText || d.country || d.date || d.launchOnly);

export interface Placed extends IncidentDraft {
  at: PlaceResult;
  /** First day it was reported. */
  day: string;
}

/** Where a draft is, or why it is nowhere. */
export function placeDraft(d: IncidentDraft, gaz: Gazetteer): PlaceResult {
  if (d.launchOnly) return { unplaced: "launch_site" };
  const text = d.placeText;
  if (d.kind === "strike" && text && d.reports.every((r) => namesLaunchSite(r.quote, text)))
    return { unplaced: "launch_site" };
  return placeOf(text, d.country, gaz);
}

const DAY = 86_400_000;
const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY;
export const isDay = (d: string | undefined): d is string => d?.length === 10;

const reportKey = (r: IncidentReport) => `${r.postId ?? r.source}|${foldName(r.quote)}`;

const union = <T>(lists: readonly (readonly T[])[], key: (t: T) => string): T[] => [
  ...new Map(lists.flat().map((t) => [key(t), t])).values(),
];

function joinWeapons(lists: readonly IncidentWeapon[][]): IncidentWeapon[] {
  const all = [...new Set(lists.flat())];
  const stated = all.filter((w) => w !== "not_stated");
  return stated.length ? stated : ["not_stated"];
}

/** A small, stable id: from the first report, so a later one does not break a link. */
function idOf(kind: string, where: string, reports: readonly IncidentReport[]): string {
  const first = reports.map((r) => `${r.reportedOn}|${reportKey(r)}`).sort()[0];
  let h = 0xcbf29ce484222325n;
  for (const c of `${kind}|${where}|${first}`)
    h = BigInt.asUintN(64, (h ^ BigInt(c.codePointAt(0)!)) * 0x100000001b3n);
  return `inc_${h.toString(36)}`;
}

/** Every system once, with what a report says was done to it when one does. */
function joinSystems(group: readonly Placed[]): IncidentSystem[] {
  const by = new Map<string, IncidentSystem>();
  for (const s of group.flatMap((g) => g.systems)) if (!by.get(s.id)?.role) by.set(s.id, s);
  return [...by.values()];
}

/** What the incident reader filed on a post, as folded quotes; none is an answer too. */
type ReaderSaid = ReadonlyMap<string, readonly string[]>;

function toIncident(joined: readonly Placed[], read: ReaderSaid): Incident {
  // The most exact place first: "Prymorske" says more than the region another outlet gives.
  const group = [...joined].sort((a, b) => precisionRank(a.at) - precisionRank(b.at));
  const reports = union(
    group.map((g) => g.reports),
    reportKey,
  ).sort((a, b) => a.reportedOn.localeCompare(b.reportedOn));
  const dated = group.find((g) => isDay(g.date)) ?? group.find((g) => g.date);
  const first = group[0]!;
  const at = (group.find((g) => g.at.place) ?? first).at;
  const unfound =
    !!at.place &&
    reports.every((r) => {
      const said = r.readBy === "extraction" ? read.get(r.postId ?? "") : undefined;
      const quote = foldName(r.quote);
      return !!said && !said.some((q) => q.includes(quote) || quote.includes(q));
    });
  const placeText = (group.find((g) => g.at.place) ?? group.find((g) => g.placeText))?.placeText;
  const country = at.place?.country || group.find((g) => g.country)?.country;
  const dateLabel = dated?.dateLabel ?? group.find((g) => g.dateLabel)?.dateLabel;
  return {
    id: idOf(
      first.kind,
      at.place ? `${at.place.id}|${at.place.precision}` : foldName(placeText ?? ""),
      reports,
    ),
    kind: first.kind,
    weapons: joinWeapons(group.map((g) => g.weapons)),
    ...(placeText ? { placeText } : {}),
    ...(country ? { country } : {}),
    ...(at.place ? { place: at.place } : { unplaced: at.unplaced }),
    ...(dated?.date ? { date: dated.date } : {}),
    ...(dateLabel ? { dateLabel } : {}),
    reportedOn: reports.find((r) => r.reportedOn)?.reportedOn ?? "",
    systems: joinSystems(group),
    reports,
    outlets: new Set(reports.map((r) => outletKey(r.source) || r.source)).size,
    ...(unfound ? { readerFoundNone: true as const } : {}),
  };
}

/**
 * Joins the drafts that are one incident.
 *
 * - Two drafts of one sentence in one post are one, whatever system each was filed under.
 * - Otherwise: same kind, same place at the same precision, same day. An unplaced draft joins only
 *   on the same wording of the place, and only when both state the same date. Two reports of one
 *   month ("in July") join as well; two of one year do not.
 * - The extraction and the incident reader can both read a post. When one of them has the place and
 *   the other does not, and their quotes overlap, they are one incident. So they are when the
 *   reader has the place and found one incident of the kind in the post.
 * - A draft without a date joins the one dated incident of its kind and place at most a day before
 *   it was reported, unless its wording says it was some other day. With two such incidents it stays apart, and two undated drafts of different
 *   days are never joined: Kyiv is attacked on consecutive days.
 * - What the place's wording keeps apart is joined last (join.ts).
 *
 * `read` holds the posts the incident reader has read in full, also those it found nothing in.
 */
export function buildIncidents(
  drafts: readonly IncidentDraft[],
  gaz: Gazetteer,
  read: ReadonlySet<string> = new Set(),
): Incident[] {
  const placed: Placed[] = drafts.filter(isOccasion).map((d) => ({
    ...d,
    at: placeDraft(d, gaz),
    day:
      d.reports
        .map((r) => r.reportedOn)
        .filter(Boolean)
        .sort()[0] ?? "",
  }));

  // The place a draft is at, as a key: a town and its region are two places.
  const spot = (p: Placed): string | undefined =>
    p.at.place
      ? `${p.at.place.id}|${p.at.place.precision === "near" ? "near" : ""}`
      : p.placeText && p.date
        ? `text:${p.country ?? ""}|${foldName(p.placeText)}`
        : undefined;

  const groups = new Map<string, Placed[]>();
  const put = (key: string, p: Placed) => {
    const g = groups.get(key);
    if (g) g.push(p);
    else groups.set(key, [p]);
  };
  const undated: { p: Placed; where: string }[] = [];
  let alone = 0;
  for (const p of placed) {
    const where = spot(p);
    // A year is no occasion: two reports of "2026" in one town are not known to be one incident.
    if (!where || p.date?.length === 4) put(`alone:${p.kind}:${alone++}`, p);
    else if (p.date) put(`${p.kind}|${where}|${p.date}`, p);
    else undated.push({ p, where });
  }
  const dated = [...groups.entries()].flatMap(([key, g]) =>
    isDay(g[0]!.date) && !key.startsWith("alone:") ? [{ key, date: g[0]!.date }] : [],
  );
  for (const { p, where } of undated) {
    const prefix = `${p.kind}|${where}|`;
    const apart = statesAnotherDay(p.dateLabel);
    const fits =
      p.day && !apart
        ? dated.filter(({ key, date }) => {
            if (!key.startsWith(prefix)) return false;
            const age = daysBetween(date, p.day);
            return age >= 0 && age <= 1;
          })
        : [];
    const other = apart ? ` for ${foldName(p.dateLabel!)}` : "";
    put(fits.length === 1 ? fits[0]!.key : `${prefix}reported ${p.day}${other}`, p);
  }

  // One sentence filed under several systems is one incident, also when nothing else joined it.
  const parent = new Map([...groups.keys()].map((k) => [k, k]));
  const root = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    return r;
  };
  const bySentence = new Map<string, string>();
  for (const [key, g] of groups)
    for (const p of g)
      for (const r of p.reports) {
        // A sentence can tell of two places: only drafts of the same wording of the place are one.
        const sentence = `${p.kind}|${reportKey(r)}|${foldName(p.placeText ?? "")}`;
        const seen = bySentence.get(sentence);
        if (seen) parent.set(root(key), root(seen));
        else bySentence.set(sentence, key);
      }
  const placedIn = new Map<
    string,
    { key: string; quote: string; p: Placed; byReader: boolean }[]
  >();
  type Visit = (key: string, p: Placed, post: string, quote: string, byReader: boolean) => void;
  const each = (visit: Visit) => {
    for (const [key, g] of groups)
      for (const p of g)
        for (const r of p.reports)
          if (r.postId)
            visit(
              key,
              p,
              `${p.kind}|${r.postId}`,
              foldName(r.quote),
              r.readBy === "incident_reader",
            );
  };
  each((key, p, post, quote, byReader) => {
    if (p.at.place)
      placedIn.set(post, [...(placedIn.get(post) ?? []), { key, quote, p, byReader }]);
  });
  each((key, p, post, quote, byReader) => {
    if (p.at.place) return;
    const inPost = placedIn.get(post) ?? [];
    const roots = (list: typeof inPost) => [...new Set(list.map((o) => root(o.key)))];
    let same = roots(inPost.filter((o) => o.quote.includes(quote) || quote.includes(o.quote)));
    // The reader lists every incident of a post: when it has one of the kind, that is the one the
    // extraction filed under a system, unless the two are dated apart.
    if (!same.length && !byReader)
      same = roots(
        inPost.filter(
          (o) => o.byReader && !(isDay(o.p.date) && isDay(p.date) && o.p.date !== p.date),
        ),
      );
    if (same.length === 1) parent.set(root(key), same[0]!);
  });

  const joined = new Map<string, Placed[]>();
  for (const [key, g] of groups) {
    const r = root(key);
    joined.set(r, [...(joined.get(r) ?? []), ...g]);
  }
  const said = new Map<string, string[]>([...read].map((postId) => [postId, []]));
  for (const r of drafts.flatMap((d) => d.reports))
    if (r.readBy === "incident_reader") said.get(r.postId ?? "")?.push(foldName(r.quote));
  const incidents = joinKindred([...joined.values()]).map((g) => toIncident(g, said));
  // One sentence can hold two strikes at one place: the later one is told apart by its date.
  const ids = new Set<string>();
  for (const i of [...incidents].sort((a, b) => incidentDay(a).localeCompare(incidentDay(b)))) {
    for (let n = 2, id = i.id; ids.has(i.id); n++) i.id = `${id}_${n}`;
    ids.add(i.id);
  }
  return incidents.sort((a, b) => {
    const byDay = incidentDay(b).localeCompare(incidentDay(a));
    return byDay || b.outlets - a.outlets || a.id.localeCompare(b.id);
  });
}

/**
 * The day an incident is sorted and filtered by: the day it happened, else the day it was reported.
 * One dated to a month or a year is placed at its report when that falls inside the span, and at
 * the start of the span otherwise ("in July", reported in December).
 */
export function incidentDay(i: Pick<Incident, "date" | "reportedOn">): string {
  if (!i.date || isDay(i.date)) return i.date ?? i.reportedOn;
  return i.reportedOn.startsWith(i.date) ? i.reportedOn : `${i.date}-01-01`.slice(0, 10);
}
