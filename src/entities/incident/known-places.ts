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

const sector = (
  id: string,
  town: string,
  region: string,
  [lat, lon]: [number, number],
  match: RegExp,
): KnownPlace => ({
  id: `k:${id}-sector`,
  name: `${town} sector`,
  country: "UA",
  region,
  lat,
  lon,
  precision: "near",
  match,
});

const nuclear = (
  id: string,
  name: string,
  region: [string, string],
  at: [number, number],
  stems: string,
): KnownPlace =>
  facility(
    `${id}-npp`,
    `${name} Nuclear Power Plant`,
    region,
    at,
    new RegExp(`(?:${stems})\\p{L}* (?:nuclear|npp|аэс|аес|атомн)`, "u"),
  );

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
  // Sectors whose name the register cannot settle: "Lyman" alone is a dozen villages.
  sector(
    "lyman",
    "Lyman",
    "05",
    [48.99, 37.81],
    /краснолиманск\p{L}*|лиманськ\p{L}* напрям|lyman (?:sector|direction|front)/u,
  ),
  sector(
    "kostiantynivka",
    "Kostiantynivka",
    "05",
    [48.53, 37.71],
    /константиновск\p{L}* направлен|костянтин[іи]вськ\p{L}* напрям/u,
  ),
  sector(
    "orikhiv",
    "Orikhiv",
    "26",
    [47.567, 35.786],
    /ореховск\p{L}* направлен|ор[іи]х[іи]вськ\p{L}* напрям/u,
  ),
  facility(
    "kirovske-airfield",
    "Kirovske airfield",
    ["UA", "11"],
    [45.17, 35.18],
    /kirovsko?[ey] air|кировск\p{L}* аэродром|аэродром\p{L}* кировск|к[іи]ровськ\p{L}* аеродром|аеродром\p{L}* к[іи]ровськ/u,
  ),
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
  facility(
    "pivdennyi-port",
    "Pivdennyi port",
    ["UA", "17"],
    [46.605, 31.02],
    /(?:port of|порт\p{L}*) (?:pivdenn?\p{L}*|yuzhn\p{L}*|южн\p{L}*|південн\p{L}*)|(?:pivdenn?y\p{L}*|yuzhny\p{L}*|південн\p{L}*) (?:sea)?(?:port|порт)/u,
  ),
  nuclear("kursk", "Kursk", ["RU", "41"], [51.675, 35.606], "kursk|курск"),
  nuclear("smolensk", "Smolensk", ["RU", "69"], [54.169, 33.247], "smolensk|смоленск"),
  nuclear("novovoronezh", "Novovoronezh", ["RU", "86"], [51.275, 39.2], "novovoronezh|нововоронеж"),
  nuclear("rostov", "Rostov", ["RU", "61"], [47.6, 42.37], "rostov|ростовск"),
  nuclear("kalinin", "Kalinin", ["RU", "77"], [57.906, 35.06], "kalinin|калининск"),
  nuclear("leningrad", "Leningrad", ["RU", "42"], [59.85, 29.05], "leningrad|ленинградск"),
  nuclear("khmelnytskyi", "Khmelnytskyi", ["UA", "09"], [50.302, 26.648], "khmelnyt|хмельни"),
  nuclear("rivne", "Rivne", ["UA", "19"], [51.328, 25.892], "rivne|ровенск|р[іи]вненс"),
  nuclear(
    "south-ukraine",
    "South Ukraine",
    ["UA", "16"],
    [47.812, 31.22],
    "south ukraine|южно ?украинск|південно ?українськ|pivdennoukrainsk",
  ),
  nuclear(
    "chornobyl",
    "Chornobyl",
    ["UA", "13"],
    [51.389, 30.099],
    "ch[eo]rnob[yi]l|чернобыл|чорнобил",
  ),
];

/**
 * Open water, matched on the text as written and used when nothing else in it is a place: a strike
 * on "the Black Sea port of Odesa" is in Odesa, and Черноморск is a town.
 */
export const WATERS: readonly KnownPlace[] = [
  water(
    "sea-of-azov",
    "Sea of Azov",
    [46.0, 36.6],
    120,
    /sea of azov|азовс\p{L}* (?:мор|аквато)\p{L}*/iu,
  ),
  water(
    "black-sea",
    "Black Sea",
    [43.9, 33.5],
    260,
    /black sea|(?:черноморск|чорноморськ)\p{L}* (?:аквато|побереж|узбереж)\p{L}*|ч(?:[её]рн|орн)\p{L}{1,3} мор\p{L}{1,2}(?!\p{L})/iu,
  ),
  water(
    "kerch-strait",
    "Kerch Strait",
    [45.2, 36.55],
    25,
    /kerch strait|керченск\p{L}* пролив\p{L}*|керченськ\p{L}* проток\p{L}*/iu,
  ),
  water(
    "strait-of-hormuz",
    "Strait of Hormuz",
    [26.55, 56.3],
    70,
    /strait of hormuz|ормузск\p{L}* пролив\p{L}*|ормузьк\p{L}* прото\p{L}*/iu,
  ),
  water(
    "red-sea",
    "Red Sea",
    [18.5, 39.6],
    350,
    /red sea|красн\p{L}{1,3} мор\p{L}{1,2}(?!\p{L})|червон\p{L}{1,3} мор\p{L}{1,2}(?!\p{L})/iu,
  ),
  water(
    "persian-gulf",
    "Persian Gulf",
    [26.9, 51.6],
    250,
    /persian gulf|arabian gulf|персидск\p{L}* залив\p{L}*|перськ\p{L}* заток\p{L}*/iu,
  ),
  water(
    "baltic-sea",
    "Baltic Sea",
    [57.5, 19.5],
    300,
    /baltic sea|балтийск\p{L}* мор\p{L}*|балтійськ\p{L}* мор\p{L}*/iu,
  ),
];
