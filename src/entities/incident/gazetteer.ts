import { placeKey } from "./place-name";

/** The place register: one tab-separated line per place, written by scripts/build-gazetteer.mjs. */

export type GazetteerType = "town" | "quarter" | "airfield" | "district" | "region" | "country";

export interface GazetteerPlace {
  id: string;
  country: string;
  /** GeoNames region code within the country; "" for a country. */
  region: string;
  type: GazetteerType;
  lat: number;
  lon: number;
  population: number;
  name: string;
}

export interface Gazetteer {
  find(key: string): readonly GazetteerPlace[];
  /** The region a place lies in. */
  regionOf(p: Pick<GazetteerPlace, "country" | "region">): GazetteerPlace | undefined;
  size: number;
}

export function parseGazetteer(text: string): Gazetteer {
  const byKey = new Map<string, GazetteerPlace[]>();
  const regions = new Map<string, GazetteerPlace>();
  let size = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    const [id, country, region, type, lat, lon, population, names] = line.split("\t");
    if (!names) continue;
    const all = names.split("|");
    const place: GazetteerPlace = {
      id: id!,
      country: country!,
      region: region!,
      type: type as GazetteerType,
      lat: Number(lat),
      lon: Number(lon),
      population: Number(population),
      name: all[0]!,
    };
    size++;
    if (place.type === "region") regions.set(`${country}.${region}`, place);
    for (const key of new Set(all.map(placeKey))) {
      if (key.length < 3) continue;
      const list = byKey.get(key);
      if (list) list.push(place);
      else byKey.set(key, [place]);
    }
  }
  return {
    find: (key) => byKey.get(key) ?? [],
    regionOf: (p) => regions.get(`${p.country}.${p.region}`),
    size,
  };
}
