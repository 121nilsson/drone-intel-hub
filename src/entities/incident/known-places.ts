import type { PlacePrecision } from "./types";

/**
 * Places reports name that a register of towns does not hold: bridges, plants, airfields named after
 * a nickname. Written by hand and matched before the register, whatever country the report states:
 * the Crimean Bridge arrives as Russian, Ukrainian and without a country. Coordinates are GeoNames'
 * where it has the place, otherwise the middle of the structure, to about a kilometre.
 */
export interface KnownPlace {
  id: string;
  name: string;
  country: string;
  region: string;
  lat: number;
  lon: number;
  precision: PlacePrecision;
  /** Half the width of an area no region outline exists for. */
  radiusKm?: number;
  /** Matched on folded text (place-name.ts): lower case, no apostrophes or hyphens. */
  match: RegExp;
}

const facility = (
  id: string,
  name: string,
  [country, region]: [string, string],
  [lat, lon]: [number, number],
  match: RegExp,
): KnownPlace => ({
  id: `k:${id}`,
  name,
  country,
  region,
  lat,
  lon,
  precision: "facility",
  match,
});

/** Open water: an area with no country, so whatever country the report states does not matter. */
const water = (
  id: string,
  name: string,
  [lat, lon]: [number, number],
  radiusKm: number,
  match: RegExp,
): KnownPlace => ({
  id: `k:${id}`,
  name,
  country: "",
  region: "",
  lat,
  lon,
  precision: "region",
  radiusKm,
  match,
});

export const KNOWN_PLACES: readonly KnownPlace[] = [
  {
    // Called after the town's former name, Krasnyi Lyman; "Lyman" alone is a dozen villages.
    id: "k:lyman-sector",
    name: "Lyman sector",
    country: "UA",
    region: "05",
    lat: 48.99,
    lon: 37.81,
    precision: "near",
    match: /краснолиманск\p{L}*|лиманськ\p{L}* напрям|lyman (?:sector|direction|front)/u,
  },
  facility(
    "crimean-bridge",
    "Crimean Bridge",
    ["UA", "11"],
    [45.284, 36.532],
    /(?:crimean?|kerch)(?: strait)? bridge|bridge (?:across|over) the kerch strait|(?:крымск|керченск|кримськ|керченськ)\p{L}* (?:мост|м[іо]ст)/u,
  ),
  facility(
    "antonivka-bridge",
    "Antonivskyi Bridge",
    ["UA", "08"],
    [46.67, 32.72],
    /anton[io]v\p{L}* (?:road )?bridge|антон[іо]в\p{L}* (?:мост|м[іо]ст)/u,
  ),
  facility(
    "dnipro-hes",
    "Dnipro Hydroelectric Station",
    ["UA", "26"],
    [47.869, 35.087],
    /dn[ie]+p(?:ro|er|r) ?(?:hydro\p{L}*|hes)|дн[іе]про ?г[еэ][сз]|днепровск\p{L}* гэс|дніпровськ\p{L}* гес/u,
  ),
  facility(
    "zaporizhzhia-npp",
    "Zaporizhzhia Nuclear Power Plant",
    ["UA", "26"],
    [47.507, 34.585],
    /zaporizh\p{L}* (?:nuclear|npp)|\bznpp\b|запор[іо]\p{L}* (?:аэс|аес)|(?:^| )(?:заэс|заес)(?: |$)/u,
  ),
  facility(
    "alabuga",
    "Alabuga special economic zone",
    ["RU", "73"],
    [55.82, 52.05],
    /alabuga|алабу[гз]/u,
  ),
  water(
    "sea-of-azov",
    "Sea of Azov",
    [46.0, 36.6],
    120,
    /sea of azov|азовс\p{L}* (?:мор|аквато)|приазов/u,
  ),
  water(
    "black-sea",
    "Black Sea",
    [43.9, 33.5],
    260,
    /black sea|черноморск\p{L}*|чорноморськ\p{L}* (?:аквато|узбереж)|черно\p{L}* мор|чорно\p{L}* мор/u,
  ),
  water(
    "kerch-strait",
    "Kerch Strait",
    [45.2, 36.55],
    25,
    /kerch strait|керченск\p{L}* пролив|керченськ\p{L}* прото/u,
  ),
  water(
    "strait-of-hormuz",
    "Strait of Hormuz",
    [26.55, 56.3],
    70,
    /strait of hormuz|ормузск\p{L}* пролив|ормузьк\p{L}* прото/u,
  ),
  water("red-sea", "Red Sea", [18.5, 39.6], 350, /red sea|красно\p{L}* мор|червон\p{L}* мор/u),
  water(
    "persian-gulf",
    "Persian Gulf",
    [26.9, 51.6],
    250,
    /persian gulf|arabian gulf|персидск\p{L}* залив|перськ\p{L}* заток/u,
  ),
  water(
    "baltic-sea",
    "Baltic Sea",
    [57.5, 19.5],
    300,
    /baltic sea|балтийск\p{L}* мор|балтійськ\p{L}* мор/u,
  ),
];
