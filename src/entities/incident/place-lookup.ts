import type { Gazetteer, GazetteerPlace } from "./gazetteer";
import { KNOWN_PLACES, WATERS, type KnownPlace } from "./known-places";
import { foldName, isDistrictWord, isRegionWord, locativeKey, placeKey } from "./place-name";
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
/** "the Dnipro River", "левый берег Днепра" are not the town. */
const RIVER =
  /\p{Lu}[\p{L}'’-]*\s+[Rr]iver\b|(?<!\p{L})(?:Волг[аеиу]|Volga)(?!\p{L}|-)|(?<!\p{L})(?:рек[аиуе]|річк\p{L}*|рік[аиу]|ріці)\s+\p{Lu}\p{L}*|(?:бере[гз]\p{L}*|через|bank of(?: the)?|across the|over the|along the)\s+(?:Dn|Дн)\p{L}*/gu;
const NEAR =
  /(?:^|[^\p{L}])(?:near|off|outside|around|vicinity|outskirts|sector|direction|front|coast|біля|поблизу|неподалік|під|околиц\p{L}*|(?:north|south)?(?:east|west)? of|(?:северо|юго|північно|південно)?[- ]?(?:восточнее|западнее|севернее|южнее|східніше|західніше|північніше|південніше)|напрям\p{L}*|узбережж\p{L}*|возле|под|около|вблизи|окраин\p{L}*|в районе|направлени\p{L}*|побереж\p{L}*|лес\p{L}*|ліс\p{L}*)(?![\p{L}])/iu;

/** "Покровское направление", "на Сумському напрямку". */
const DIRECTION = /(\p{L}+[сцзч]ь?к(?:ое|ом|ому|ого|ий|ій|им|ім))\s+(?:направлени|напрям)/iu;
/** Where there is a front or a border to have sectors, whatever country a report files them under. */
const FRONT = new Set(
  "UA.05,UA.14,UA.26,UA.08,UA.07,UA.21,UA.02,UA.11,RU.09,RU.10,RU.41".split(","),
);
const CRIMEA = "r:UA.11";
/** The four cities that are regions of their own, beside a region of the same name around them. */
const CITY_REGION = new Set(["r:UA.12", "r:UA.20", "r:RU.48", "r:RU.66"]);
/** No sector is called after a smaller place. */
const VILLAGE = 2_000;
/** District names a dozen cities have; without the city they say nothing. */
const COMMON_DISTRICT =
  /^(?:shevch|шевч|tsentr|central|центр|zavod|завод|lenin|ленин|sov[iy]e|совет|радян|sobor|собор|industr|[іи]ндустр|жовтн|октябр|kyivsk|київськ|киевск|moskov|москов|prymorsk|примор)/iu;
/** What a town lends its adjective to: "Рязанский НПЗ", "Севастопольская бухта". */
const FACILITY =
  /^(?:нпз|нефтеперераб\p{L}*|нефтебаз\p{L}*|нафтобаз\p{L}*|бухт\p{L}*|порт\p{L}*|завод\p{L}*|тэц|тец|тэс|тес|гэс|гес|аэропорт\p{L}*|аеропорт\p{L}*|аэродром\p{L}*|аеродром\p{L}*|верф\p{L}*|мост\p{L}*)$/iu;
const LARGE = 50_000;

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
  /** Followed by "region" or "district" in some language, or preceded by "province", "Republic of". */
  as?: "region" | "district";
}

/** The towns an adjective may be made from: "Сумское" from Сумы, "Константиновское" from Константиновка. */
function adjectiveKeys(name: string): string[] {
  const town = /^(\p{L}{2,}?)(?:[сз]ь?к|[цч]ьк)(?:ое|ом|ому|ого|ий|ій|им|ім|ая|ой|ую|а|у)$/iu.exec(
    name,
  )?.[1];
  return town
    ? ["", "ы", "е", "ка", "ск"].map((end) => placeKey(town + end)).filter((k) => k.length >= 3)
    : [];
}

/** The town a front sector is called after, among the regions that have one. */
function sector(adjective: string, gaz: Gazetteer): PlaceResult {
  const fits = [placeKey(adjective), ...adjectiveKeys(adjective)]
    .flatMap((key) => gaz.find(key))
    .filter((p) => p.type === "town" && FRONT.has(regionKey(p)) && p.population >= VILLAGE);
  const town = largest([...new Set(fits)]);
  if (town) return { place: placed(town, "near", gaz) };
  return no(fits.length ? "ambiguous" : "unknown");
}

/** The words for a region that stand before its name. */
const LEADING_REGION =
  /^(?:republics?|provinces?|республ[иі]к\p{L}*|пров[иі]нц\p{L}*|штат\p{L}*)$/iu;

/** Every register place the capitalised runs of the text name, longest run first. */
function hitsOf(tokens: readonly Token[], gaz: Gazetteer): Hit[][] {
  const taken = new Array<boolean>(tokens.length).fill(false);
  const groups: Hit[][] = [];
  for (let size = Math.min(4, tokens.length); size >= 1; size--)
    for (let from = 0; from + size <= tokens.length; from++) {
      const run = tokens.slice(from, from + size);
      if (run[0]!.segment !== run.at(-1)!.segment || !run[0]!.capital) continue;
      if (taken.slice(from, from + size).some(Boolean)) continue;
      if (run.every((t) => isRegionWord(foldName(t.text)))) continue;
      if (size === 1 && FILLER.test(run[0]!.text)) continue;
      // "Mykolaiv rural community" is a commune somewhere, named after a village.
      if (
        /^(?:rural|hromada|громад\p{L}*|сельсовет\p{L}*)$/iu.test(tokens[from + size]?.text ?? "")
      )
        continue;
      const name = run.map((t) => t.text).join(" ");
      const next = tokens[from + size];
      // "Рязанский НПЗ" is Ryazan's, not the village of Ryazanskaya's.
      const lent = size === 1 && next && FACILITY.test(next.text) ? adjectiveKeys(name) : [];
      const found = lent.length
        ? [...lent, placeKey(name)]
            .map((key, i) =>
              gaz.find(key).filter((p) => p.population >= (i < lent.length ? LARGE : SMALL)),
            )
            .find((l) => l.length)
        : [placeKey(name), locativeKey(name)]
            .map((key) => (key ? gaz.find(key) : []))
            .find((l) => l.length);
      if (!found) continue;
      const kind = [...run, ...(next?.segment === run[0]!.segment ? [next] : [])]
        .map((t) => foldName(t.text))
        .find(isRegionWord);
      const before = tokens[from - (tokens[from - 1]?.text === "of" ? 2 : 1)];
      const as =
        kind !== undefined
          ? isDistrictWord(kind)
            ? "district"
            : "region"
          : /щин|ччин/iu.test(run.at(-1)!.text) ||
              (before?.segment === run[0]!.segment && LEADING_REGION.test(before.text))
            ? "region"
            : undefined;
      taken.fill(true, from, from + size);
      groups.push(
        found.map((place) => ({
          place,
          from,
          to: from + size,
          segment: run[0]!.segment,
          ...(as ? { as } : {}),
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
/** Under this a town is not what a bare name means when a region has the same name. */
const SMALL = 12_000;
const regionKey = (p: GazetteerPlace) => `${p.country}.${p.region}`;

/**
 * The one place among those a name fits, or undefined when none stands out. A town is what a bare
 * name means: a quarter or a district called the same counts only when no town is.
 */
function pick(hits: readonly Hit[]): GazetteerPlace | undefined {
  const all = [...new Map(hits.map((h) => [h.place.id, h.place])).values()];
  const areas = all.filter((p) => p.type === "district" || p.type === "quarter");
  const towns = all.filter((p) => !areas.includes(p));
  const [meant, otherwise] = hits[0]?.as ? [areas, towns] : [towns, areas];
  return largest(meant.length ? meant : otherwise);
}

function largest(places: readonly GazetteerPlace[]): GazetteerPlace | undefined {
  const [first, second] = [...places].sort((a, b) => b.population - a.population);
  if (!first || !second) return first;
  // Every larger city has a Shevchenkivskyi district.
  if (first.type === "district" || first.type === "quarter") return undefined;
  return first.population >= SMALL && first.population >= 10 * Math.max(second.population, 1)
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
  const known = KNOWN_PLACES.find((k) => k.match.test(foldName(raw)));
  if (known && !/(?:^|\s)(?:and|та|і|и)\s/iu.test(raw)) return { place: knownPlace(known, gaz) };
  if (NOT_A_PLACE.test(raw)) return no("unknown");

  const water = WATERS.find((k) => k.match.test(raw));
  if (!water) return byRegister(raw, statedCountry, gaz);
  // "the Black Sea port of Odesa" is in Odesa.
  const rest = byRegister(raw.replace(water.match, " "), statedCountry, gaz);
  return rest.place && rest.place.precision !== "region" ? rest : { place: knownPlace(water, gaz) };
}

function knownPlace(known: KnownPlace, gaz: Gazetteer): IncidentPlace {
  const region = gaz.regionOf(known);
  return {
    id: known.id,
    name: known.name,
    country: known.country,
    ...(known.region ? { region: `${known.country}.${known.region}` } : {}),
    ...(region ? { regionName: region.name } : {}),
    lat: known.lat,
    lon: known.lon,
    precision: known.precision,
    ...(known.radiusKm ? { radiusKm: known.radiusKm } : {}),
  };
}

/**
 * "Poseidon and Tavria recreation centers, Kherson region": the region both lie in, when nothing
 * known before it lies elsewhere.
 */
function sharedRegion(
  raw: string,
  groups: readonly Hit[][],
  statedCountry: string | undefined,
  gaz: Gazetteer,
): PlaceResult | undefined {
  const last = raw.split(",").at(-1)!;
  if (last === raw || JOINED.test(last)) return undefined;
  const at = byRegister(last, statedCountry, gaz);
  const elsewhere = groups.some((g) =>
    g.every(({ place: p }) => `r:${regionKey(p)}` !== at.place?.id && p.population >= SMALL),
  );
  return at.place?.precision === "region" && !elsewhere ? at : undefined;
}

function byRegister(raw: string, statedCountry: string | undefined, gaz: Gazetteer): PlaceResult {
  const adjective = DIRECTION.exec(raw)?.[1];
  if (adjective) return sector(adjective, gaz);

  const tokens = tokensOf(raw.replace(RIVER, " "));
  const groups = hitsOf(tokens, gaz);
  if (!groups.length) return no("unknown");
  const whole = groups.length === 1 && groups[0]![0]!.to - groups[0]![0]!.from === tokens.length;
  if (JOINED.test(raw) && !whole)
    return sharedRegion(raw, groups, statedCountry, gaz) ?? no("several_places");

  // A country the text names outranks the one filed beside it.
  const countryOf = (g: Hit[]) => g.find((h) => h.place.type === "country")?.place;
  const named = groups.map(countryOf).find(Boolean);
  const country = named?.id.slice(2) ?? statedCountry;
  const inCountry = (p: GazetteerPlace) =>
    !country || p.country === country || (CONTESTED.has(regionKey(p)) && country === "RU");

  // "Vyazovoye, Belgorod region": the region narrows the town.
  const areasOf = (g: Hit[]) =>
    g.flatMap(({ place: p }) =>
      p.type === "region" && inCountry(p) && !CITY_REGION.has(p.id) ? [p] : [],
    );
  const regionGroups = groups.filter((g) => {
    if (!areasOf(g).length || g[0]!.as === "district") return false;
    // "Чечня" is also a quarter of a Donetsk town: a small place does not outweigh a region.
    return (
      g[0]!.as === "region" ||
      g.some(({ place: p }) => p.id === CRIMEA) ||
      g.every(({ place: p }) => p.type === "region" || !inCountry(p) || p.population < SMALL)
    );
  });
  const regions = new Set(regionGroups.flatMap((g) => areasOf(g).map(regionKey)));
  if (regions.size > 1 && regionGroups.length > 1) return no("several_places");

  const towns = groups
    .filter((g) => !regionGroups.includes(g) && !(countryOf(g) && g[0]!.to - g[0]!.from >= 1))
    .map((g) =>
      g.filter(
        ({ place, as }) =>
          RANK[place.type] < 3 &&
          (!as || place.type === "district" || place.type === "quarter") &&
          inCountry(place) &&
          (!regions.size || regions.has(regionKey(place))),
      ),
    )
    .filter((g) => g.length);

  // "Obolonskyi district, Kyiv": an unknown quarter beside a town leaves the town.
  const settled = towns
    .map((g) => ({ place: pick(g), hits: g }))
    .sort((a, b) => (b.place?.population ?? 0) - (a.place?.population ?? 0));
  // "Shevchenkivskyi district of Kharkiv" is in Kharkiv, wherever else a district has the name.
  const found = settled.filter(
    ({ place: p, hits }) =>
      p &&
      !(
        hits[0]!.as === "district" &&
        (COMMON_DISTRICT.test(tokens[hits[0]!.from]!.text) ||
          (p.type === "quarter" && settled.some((o) => o.place?.type === "town")))
      ),
  );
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
    return { place: placed(areasOf(regionGroups[0]!)[0]!, "region", gaz) };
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
