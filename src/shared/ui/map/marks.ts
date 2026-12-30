import {
  INCIDENT_KINDS,
  type Incident,
  type IncidentKind,
  type IncidentPlace,
} from "@/entities/incident/types";
import { placeWords } from "@/entities/incident/place-words";
import { EVENT_KIND_LABEL, eventsText } from "@/shared/ui/event-labels";
import { boxAround, joinBoxes, kmToWorld, project, type Box, type Point } from "./projection";

/**
 * What the map draws: one mark per place, however many incidents are reported there. The precision
 * decides the form, and the form never says more than the report: a region is an area and gets no
 * pin in its middle.
 */

/** "point": the spot is stated. "near": the town is, the spot is not. The other two are areas. */
export type MarkForm = "point" | "near" | "circle" | "outline";

export interface MapMark {
  /** The place's id in the register. */
  id: string;
  place: IncidentPlace;
  /** Newest first. */
  incidents: readonly Incident[];
  form: MarkForm;
  /** The kind they all are, or "mixed". */
  kind: IncidentKind | "mixed";
  at: Point;
  /** In world units, for "near" and "circle". */
  radius: number;
  box: Box;
}

const NEAR_KM = 20;
const DISTRICT_KM = 30;
const REGION_KM = 80;

export const isArea = (m: Pick<MapMark, "form">): boolean =>
  m.form === "circle" || m.form === "outline";

/** Marks for the incidents that have a place, most incidents first. */
export function marksOf(
  incidents: readonly Incident[],
  regionBox: (region: string) => Box | undefined = () => undefined,
): MapMark[] {
  const byPlace = new Map<string, Incident[]>();
  for (const i of incidents) {
    if (!i.place) continue;
    const here = byPlace.get(i.place.id);
    if (here) here.push(i);
    else byPlace.set(i.place.id, [i]);
  }
  return [...byPlace.values()]
    .map((here): MapMark => {
      // One report says "Kherson" and another "near Kherson": one mark, as vague as the vaguest.
      const place = (here.find((i) => i.place!.precision === "near") ?? here[0]!).place!;
      const outlineBox =
        place.precision === "region" && place.region ? regionBox(place.region) : undefined;
      const km =
        place.precision === "near"
          ? NEAR_KM
          : place.precision === "district"
            ? (place.radiusKm ?? DISTRICT_KM)
            : place.precision === "region"
              ? (place.radiusKm ?? REGION_KM)
              : 0;
      const kinds = new Set(here.map((i) => i.kind));
      return {
        id: place.id,
        place,
        incidents: here,
        form: outlineBox
          ? "outline"
          : place.precision === "near"
            ? "near"
            : km
              ? "circle"
              : "point",
        kind: kinds.size === 1 ? here[0]!.kind : "mixed",
        at: project(place.lon, place.lat),
        radius: kmToWorld(km, place.lat),
        box: outlineBox ?? boxAround(place.lon, place.lat, km),
      };
    })
    .sort((a, b) => b.incidents.length - a.incidents.length || a.id.localeCompare(b.id));
}

/** "Strike 2, Shot down 1", in the order of the kinds. */
export function kindCounts(incidents: readonly Pick<Incident, "kind">[]): string {
  return INCIDENT_KINDS.flatMap((k) => {
    const n = incidents.filter((i) => i.kind === k).length;
    return n ? [`${EVENT_KIND_LABEL[k]} ${n}`] : [];
  }).join(", ");
}

const FORM_WORDS: Record<MarkForm, string> = {
  point: "",
  near: " The exact spot is not stated.",
  circle: " Only the area is stated.",
  outline: " Only the area is stated.",
};

/** What a mark is called for a reader who does not see it. */
export function markName(m: MapMark): string {
  const n = m.incidents.length;
  const what =
    n === 1
      ? EVENT_KIND_LABEL[m.incidents[0]!.kind]
      : `${eventsText(n)}: ${kindCounts(m.incidents)}`;
  return `${placeWords(m.place)}. ${what}.${FORM_WORDS[m.form]}`;
}

/** Ukraine with its neighbours' borders: where the map opens when there is nothing to show. */
export const UKRAINE_BOX: Box = [...project(21.5, 52.6), ...project(40.6, 44.1)];

const middle = (b: Box): Point => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];

/** Share of the incidents the opening view must hold. */
const MOST = 0.8;
/** How much larger all of them may be than most of them and still be the opening view. */
const STRETCH = 1.4;

/**
 * The part of the map to open on. That is all marks, unless a few far away would shrink the rest to
 * a blot: one strike in Iran beside fifty in Ukraine. Then it is where most of them are, and the
 * map says how many lie outside.
 */
export function openingBox(marks: readonly MapMark[]): Box {
  const all = joinBoxes(marks.map((m) => m.box));
  if (!all) return UKRAINE_BOX;
  const total = marks.reduce((n, m) => n + m.incidents.length, 0);
  const median = (axis: 0 | 1) => {
    const sorted = marks
      .flatMap((m) => m.incidents.map(() => middle(m.box)[axis]))
      .sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)]!;
  };
  const centre: Point = [median(0), median(1)];
  const nearest = [...marks].sort((a, b) => reach(a, centre) - reach(b, centre));
  const kept: MapMark[] = [];
  let held = 0;
  for (const m of nearest) {
    if (held >= MOST * total) break;
    kept.push(m);
    held += m.incidents.length;
  }
  const most = joinBoxes(kept.map((m) => m.box))!;
  const span = (b: Box) => Math.max(b[2] - b[0], b[3] - b[1]);
  return span(all) <= STRETCH * Math.max(span(most), span(UKRAINE_BOX) / 2) ? all : most;
}

const reach = (m: MapMark, [x, y]: Point): number => {
  const [mx, my] = middle(m.box);
  return Math.hypot(mx - x, my - y);
};
