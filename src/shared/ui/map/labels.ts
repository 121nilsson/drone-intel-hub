import { regionWords } from "@/entities/incident/place-words";
import type { MapGeometry } from "./geometry";
import { project, type Box } from "./projection";

/**
 * The names on the map. A name is shown when what it names is wide enough to hold it, and never
 * over another name or a mark: a crowded label is worse than a missing one.
 */

export interface MapLabel {
  key: string;
  text: string;
  /** Pixels from the world's corner at this zoom. */
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  type: "country" | "region" | "city";
}

/** A city, and the zoom from which it is named. */
interface City {
  name: string;
  lat: number;
  lon: number;
  from: number;
}

const city = (name: string, lat: number, lon: number, from: number): City => ({
  name,
  lat,
  lon,
  from,
});

/** Cities to find one's way by, written by hand: the register has thousands. */
const CITIES: readonly City[] = [
  city("Kyiv", 50.45, 30.52, 4),
  city("Moscow", 55.75, 37.62, 4),
  city("Kharkiv", 49.99, 36.23, 9),
  city("Odesa", 46.48, 30.73, 9),
  city("Dnipro", 48.46, 35.04, 11),
  city("Lviv", 49.84, 24.03, 9),
  city("Donetsk", 48.0, 37.8, 11),
  city("Zaporizhzhia", 47.84, 35.14, 15),
  city("Kherson", 46.64, 32.62, 15),
  city("Mykolaiv", 46.97, 32.0, 20),
  city("Sumy", 50.91, 34.8, 15),
  city("Chernihiv", 51.49, 31.29, 15),
  city("Poltava", 49.59, 34.55, 20),
  city("Mariupol", 47.1, 37.54, 20),
  city("Luhansk", 48.57, 39.31, 20),
  city("Sevastopol", 44.6, 33.52, 15),
  city("Simferopol", 44.95, 34.1, 26),
  city("Belgorod", 50.6, 36.59, 15),
  city("Kursk", 51.73, 36.19, 13),
  city("Bryansk", 53.25, 34.37, 13),
  city("Voronezh", 51.67, 39.18, 11),
  city("Rostov-on-Don", 47.23, 39.72, 11),
  city("Krasnodar", 45.04, 38.98, 13),
  city("Novorossiysk", 44.72, 37.77, 20),
  city("Volgograd", 48.71, 44.51, 9),
  city("Saratov", 51.53, 46.03, 9),
  city("St Petersburg", 59.94, 30.31, 6),
  city("Minsk", 53.9, 27.56, 9),
  city("Warsaw", 52.23, 21.01, 9),
  city("Chisinau", 47.01, 28.86, 15),
  city("Bucharest", 44.43, 26.1, 9),
  city("Tehran", 35.69, 51.39, 7),
  city("Baghdad", 33.31, 44.37, 7),
  city("Damascus", 33.51, 36.29, 9),
  city("Sanaa", 15.35, 44.21, 7),
];

/** Where a country's name goes when the middle of its largest part is far from the news. */
const COUNTRY_SPOT: Readonly<Record<string, readonly [lon: number, lat: number]>> = {
  RU: [44, 57.5],
  UA: [31.2, 49.1],
};

const CHAR: Record<MapLabel["type"], number> = { country: 7.4, region: 5.8, city: 6.2 };
const LINE = 14;
const REGIONS_NAMED_FROM = 20;

const overlaps = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

/** The labels that fit at a zoom. `taken` are the boxes of the marks, in the same pixels. */
export function placeLabels(g: MapGeometry, k: number, taken: readonly Box[]): MapLabel[] {
  const used: Box[] = [...taken];
  const out: MapLabel[] = [];
  const add = (l: MapLabel, width: number): boolean => {
    const x0 = l.anchor === "start" ? l.x : l.anchor === "end" ? l.x - width : l.x - width / 2;
    const box: Box = [x0 - 2, l.y - LINE / 2, x0 + width + 2, l.y + LINE / 2];
    if (used.some((b) => overlaps(b, box))) return false;
    used.push(box);
    out.push(l);
    return true;
  };

  for (const c of [...g.countries].sort((a, b) => b.width - a.width)) {
    const width = c.name.length * CHAR.country;
    if (c.width * k < width * 1.15) continue;
    const spot = COUNTRY_SPOT[c.id];
    const [x, y] = spot ? project(...spot) : c.middle;
    // A name that finds a mark in its way steps aside once, up or down.
    for (const dy of [0, 20, -20]) {
      const l: MapLabel = {
        key: `c:${c.id}:${c.name}`,
        text: c.name,
        x: x * k,
        y: y * k + dy,
        anchor: "middle",
        type: "country",
      };
      if (add(l, width)) break;
    }
  }

  for (const c of CITIES) {
    if (k < c.from) continue;
    const [x, y] = project(c.lon, c.lat);
    const width = c.name.length * CHAR.city;
    const base = { key: `t:${c.name}`, text: c.name, type: "city" as const };
    const beside: Pick<MapLabel, "x" | "y" | "anchor">[] = [
      { x: x * k + 7, y: y * k, anchor: "start" },
      { x: x * k - 7, y: y * k, anchor: "end" },
      { x: x * k, y: y * k + 17, anchor: "middle" },
      { x: x * k, y: y * k - 17, anchor: "middle" },
    ];
    for (const spot of beside) if (add({ ...base, ...spot }, width)) break;
  }

  if (k >= REGIONS_NAMED_FROM)
    for (const r of g.regions.values()) {
      const text = regionWords(r.name);
      const width = text.length * CHAR.region;
      if (r.width * k < width * 1.3) continue;
      add(
        {
          key: `r:${r.id}`,
          text,
          x: r.middle[0] * k,
          y: r.middle[1] * k,
          anchor: "middle",
          type: "region",
        },
        width,
      );
    }
  return out;
}

/** The small dots of the named cities at a zoom, in the same pixels. */
export const cityDots = (k: number): { name: string; x: number; y: number }[] =>
  CITIES.filter((c) => k >= c.from).map((c) => {
    const [x, y] = project(c.lon, c.lat);
    return { name: c.name, x: x * k, y: y * k };
  });
