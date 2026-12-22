import type { Gazetteer, GazetteerPlace } from "./gazetteer";
import { KNOWN_PLACES } from "./known-places";
import { foldName, isRegionWord, locativeKey, placeKey } from "./place-name";
import type { IncidentPlace, PlacePrecision, PlaceResult, UnplacedReason } from "./types";

/**
 * Where a report's wording is, by the register and nothing else: no model gives a coordinate. One
 * clear answer is placed. A country, several places or two towns that fit equally well are not, and
 * the incident is then listed with the reason. A wrong pin costs more than a missing one.
 */

/** Regions whose places a report files under either country. */
const CONTESTED = new Set(["UA.11", "UA.20", "UA.05", "UA.14", "UA.26", "UA.08"]);

/** One of several places: "Orel, Millerovo and Hvardiyske". "Trinidad and Tobago" is tried whole. */
const JOINED = /\p{Lu}.*\s(?:and|та|і|й|и|або|или|or|to)\s.*\p{Lu}|[;/]/u;
/** A ship or an exercise carries place names and is not at them. */
const NOT_A_PLACE =
  /\b(?:HMS|USS|USNS|RFA)\b|\b(?:Operation|Exercise|operation|exercise)\b|навчан|учени[йя]|(?:ferry|tanker|vessel|frigate|corvette|паром|танкер|суд[нн]о|корабель|корабл\p{L}*|фрегат|корвет|контейнеровоз|сухогруз|суховантаж)\s+["«“]?\p{Lu}/u;
/** "the Dnipro River" is not the town. */
const RIVER =
  /\p{Lu}[\p{L}'’-]*\s+[Rr]iver\b|(?<!\p{L})(?:рек[аиуе]|річк\p{L}*|рік[аиу]|ріці)\s+\p{Lu}\p{L}*/gu;
const NEAR =
  /(?:^|[^\p{L}])(?:near|off|outside|around|vicinity|outskirts|sector|direction|front|coast|біля|поблизу|неподалік|під|околиц\p{L}*|напрям\p{L}*|узбережж\p{L}*|возле|под|около|вблизи|окраин\p{L}*|в районе|направлени\p{L}*|побереж\p{L}*|лес\p{L}*|ліс\p{L}*)(?![\p{L}])/iu;

const DIRECTION = /направлени|напрям/iu;

interface Token {
  text: string;
  capital: boolean;
  segment: number;
}

function tokensOf(text: string): Token[] {
  const out: Token[] = [];
  text.split(/[,()]/).forEach((part, segment) => {
    for (const raw of part.split(/[\s\-–—]+/)) {
      const word = raw.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, "").replace(/['’ʼ]s$/u, "");
      if (word) out.push({ text: word, capital: /^\p{Lu}/u.test(word), segment });
    }
  });
  return out;
}

/** What stands beside a name and says nothing about which place it is. */
const FILLER =
  /^(?:the|a|of|in|on|at|over|near|off|inside|central|eastern|western|northern|southern|north|south|east|west|town|city|village|settlement|temporarily|occupied|russian?s?|ukrainian?|federation|republic|autonomous|local|main|area|port|remains|air|base|airbase|airfield|airport|в|во|у|на|над|под|під|біля|возле|около|при|порт\p{L}*|город\p{L}*|м[іе]ст\p{L}*|сел\p{L}*|поселок\p{L}*|посел\p{L}*|населенн?\p{L}*|пункт\p{L}*|район\p{L}*|окупован\p{L}*|тимчасово|временно|оккупированн\p{L}*|остатк\p{L}*|аэродром\p{L}*|аеродром\p{L}*|напрям\p{L}*|направлени\p{L}*|sector|direction|front|outskirts|околиц\p{L}*|поблизу)$/iu;

interface Hit {
  place: GazetteerPlace;
  from: number;
  to: number;
  segment: number;
  /** Followed or preceded by "region", "область", "Oblast". */
  asRegion: boolean;
}

/** "Сумское направление", "Краснолиманское": the town a front sector is called after. */
function directionKeys(name: string): string[] {
  const adjective = /^(\p{L}{2,}?)(?:[сз]ь?к|[цч]ьк)(?:ое|ом|ому|ого|ий|ій|им)$/iu.exec(name);
  if (!adjective) return [];
  const town = adjective[1]!;
  return [placeKey(town), placeKey(`${town}ы`), placeKey(`${town}е`)].filter((k) => k.length >= 3);
}

/** Every register place the capitalised runs of the text name, longest run first. */
function hitsOf(tokens: readonly Token[], gaz: Gazetteer, direction: boolean): Hit[][] {
  const taken = new Array<boolean>(tokens.length).fill(false);
  const groups: Hit[][] = [];
  for (let size = Math.min(4, tokens.length); size >= 1; size--)
    for (let from = 0; from + size <= tokens.length; from++) {
      const run = tokens.slice(from, from + size);
      if (run[0]!.segment !== run.at(-1)!.segment || (!run[0]!.capital && !direction)) continue;
      if (taken.slice(from, from + size).some(Boolean)) continue;
      if (run.every((t) => isRegionWord(foldName(t.text)))) continue;
      if (size === 1 && FILLER.test(run[0]!.text)) continue;
      const name = run.map((t) => t.text).join(" ");
      const found = [...(direction ? directionKeys(name) : []), placeKey(name), locativeKey(name)]
        .map((key) => (key ? gaz.find(key) : []))
        .find((l) => l.length);
      if (!found) continue;
      const beside = [tokens[from - 1], tokens[from + size], ...run].filter(
        (t) => t && t.segment === run[0]!.segment,
      );
      const asRegion =
        beside.some((t) => isRegionWord(foldName(t!.text))) || /щин|ччин/iu.test(run.at(-1)!.text);
      taken.fill(true, from, from + size);
      groups.push(
        found.map((place) => ({
          place,
          from,
          to: from + size,
          segment: run[0]!.segment,
          asRegion,
        })),
      );
    }
  return groups;
}

const RANK: Record<GazetteerPlace["type"], number> = {
  airfield: 0,
  quarter: 1,
  town: 1,
  district: 2,
  region: 3,
  country: 4,
};
const regionKey = (p: GazetteerPlace) => `${p.country}.${p.region}`;

/**
 * The one place among those a name fits, or undefined when none stands out. A town is what a bare
 * name means: a quarter or a district called the same counts only when no town is.
 */
function pick(hits: readonly Hit[]): GazetteerPlace | undefined {
  const all = [...new Map(hits.map((h) => [h.place.id, h.place])).values()];
  const areas = all.filter((p) => p.type === "district" || p.type === "quarter");
  const towns = all.filter((p) => !areas.includes(p));
  const [meant, otherwise] = hits[0]?.asRegion ? [areas, towns] : [towns, areas];
  const places = (meant.length ? meant : otherwise).sort((a, b) => b.population - a.population);
  const [first, second] = places;
  if (!first || !second) return first;
  // Every larger city has a Shevchenkivskyi district.
  if (first.type === "district" || first.type === "quarter") return undefined;
  return first.population >= 12_000 && first.population >= 10 * Math.max(second.population, 1)
    ? first
    : undefined;
}

const no = (unplaced: UnplacedReason): PlaceResult => ({ unplaced });

export function placeOf(
  text: string | undefined,
  statedCountry: string | undefined,
  gaz: Gazetteer,
): PlaceResult {
  const raw = text
    ?.replace(/&#8217;|&rsquo;/g, "'")
    .replace(/ж\/д/giu, "")
    .trim();
  if (!raw) return no(statedCountry ? "country_only" : "no_place");
  const folded = foldName(raw);

  const known = KNOWN_PLACES.find((k) => k.match.test(folded));
  if (known && !/(?:^|\s)(?:and|та|і|и)\s/iu.test(raw)) {
    const region = gaz.regionOf(known);
    return {
      place: {
        id: known.id,
        name: known.name,
        country: known.country,
        region: `${known.country}.${known.region}`,
        ...(region ? { regionName: region.name } : {}),
        lat: known.lat,
        lon: known.lon,
        precision: known.precision,
        ...(known.radiusKm ? { radiusKm: known.radiusKm } : {}),
      },
    };
  }
  if (NOT_A_PLACE.test(raw)) return no("unknown");

  const tokens = tokensOf(raw.replace(RIVER, " "));
  const groups = hitsOf(tokens, gaz, DIRECTION.test(raw));
  if (!groups.length) return no("unknown");
  const whole = groups.length === 1 && groups[0]![0]!.to - groups[0]![0]!.from === tokens.length;
  if (JOINED.test(raw) && !whole) return no("several_places");

  // A country the text names outranks the one filed beside it.
  const countryOf = (g: Hit[]) => g.find((h) => h.place.type === "country")?.place;
  const named = groups.map(countryOf).find(Boolean);
  const country = named?.id.slice(2) ?? statedCountry;
  const inCountry = (p: GazetteerPlace) =>
    !country || p.country === country || (CONTESTED.has(regionKey(p)) && country === "RU");

  // "Vyazovoye, Belgorod region": the region narrows the town.
  const regionGroups = groups.filter((g) => {
    const areas = g.filter((h) => h.place.type === "region" && inCountry(h.place));
    return areas.length && (g[0]!.asRegion || areas.length === g.length);
  });
  const regions = new Set(
    regionGroups.flatMap((g) =>
      g
        .filter((h) => h.place.type === "region" && inCountry(h.place))
        .map((h) => regionKey(h.place)),
    ),
  );
  if (regions.size > 1 && regionGroups.length > 1) return no("several_places");

  const towns = groups
    .filter((g) => !regionGroups.includes(g) && !(countryOf(g) && g[0]!.to - g[0]!.from >= 1))
    .map((g) =>
      g.filter(
        ({ place, asRegion }) =>
          RANK[place.type] < 3 &&
          (!asRegion || place.type === "district" || place.type === "quarter") &&
          inCountry(place) &&
          (!regions.size || regions.has(regionKey(place))),
      ),
    )
    .filter((g) => g.length);

  // "Obolonskyi district, Kyiv": an unknown quarter beside a town leaves the town.
  const settled = towns
    .map((g) => ({ place: pick(g), hits: g }))
    .sort((a, b) => (b.place?.population ?? 0) - (a.place?.population ?? 0));
  const found = settled.filter((s) => s.place);
  if (found.length) {
    const best = found[0]!.place!;
    // Two towns far apart in one wording: which one is meant is not ours to say.
    if (
      found.some(
        ({ place: p }) =>
          p !== best && Math.hypot(p!.lat - best.lat, (p!.lon - best.lon) * 0.65) > 0.6,
      )
    )
      return no("several_places");
    // A bare name out of a longer phrase, with no country to hold it to, is a coincidence.
    const hit = found[0]!.hits[0]!;
    const rest = tokens.filter(
      (t, i) => (i < hit.from || i >= hit.to) && !FILLER.test(t.text) && t.segment === hit.segment,
    );
    if (!country && !["UA", "RU"].includes(best.country) && rest.length) return no("unknown");
    return { place: placed(best, NEAR.test(raw) ? "near" : precisionOf(best), gaz) };
  }
  if (regions.size === 1) {
    // The town named in the region is not in the register, or several fit: the region is what is known.
    const region = regionGroups[0]!.find((h) => h.place.type === "region" && inCountry(h.place))!;
    return { place: placed(region.place, "region", gaz) };
  }
  if (towns.length) return no("ambiguous");
  if (named) return no("country_only");
  return no("unknown");
}

const precisionOf = (p: GazetteerPlace): PlacePrecision =>
  p.type === "airfield"
    ? "facility"
    : p.type === "district" || p.type === "quarter"
      ? "district"
      : p.type === "region"
        ? "region"
        : "town";

function placed(p: GazetteerPlace, precision: PlacePrecision, gaz: Gazetteer): IncidentPlace {
  const region = gaz.regionOf(p);
  return {
    id: p.id,
    name: p.name,
    country: p.country,
    ...(p.region ? { region: regionKey(p) } : {}),
    ...(region && region.id !== p.id ? { regionName: region.name } : {}),
    lat: p.lat,
    lon: p.lon,
    precision,
  };
}
