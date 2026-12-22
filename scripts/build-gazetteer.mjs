/**
 * Builds the two data files behind the Events page from downloaded open data:
 *
 *   src/shared/infra/incidents/gazetteer.txt   place names and coordinates, read by the server
 *   src/shared/ui/map/geometry.json            outlines of countries and regions, drawn by the map
 *
 *   node scripts/build-gazetteer.mjs <folder with the downloads>
 *
 * The folder holds, unpacked: UA.txt, RU.txt and cities500.txt from
 * https://download.geonames.org/export/dump/ (GeoNames, CC BY 4.0: the map carries the credit line)
 * and ne_50m_admin_0_countries.geojson and ne_10m_admin_1_states_provinces.geojson from Natural
 * Earth (public domain). Both outputs are committed, so a build or a deploy downloads nothing.
 *
 * Crimea and Sevastopol: Natural Earth files them under Russia, GeoNames under Ukraine. Here they are
 * Ukraine's, and the map draws the peninsula hatched as disputed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const dir = process.argv[2];
if (!dir) throw new Error("usage: node scripts/build-gazetteer.mjs <folder with the downloads>");
const root = resolve(import.meta.dirname, "..");
const read = (f) => readFileSync(join(dir, f), "utf8");

const LATIN_OR_CYRILLIC = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{M}'’ʼ`.\- ]+$/u;
const CYRILLIC = /\p{Script=Cyrillic}/u;
const clean = (names) => {
  const out = new Map();
  for (const n of names) {
    const t = n
      ?.replace(/[’ʼ']/g, "'")
      .replace(/(?<=[a-z])'/gi, "")
      .trim();
    if (!t || t.length < 3 || t.length > 60 || !LATIN_OR_CYRILLIC.test(t)) continue;
    // Spellings that read as one name to the lookup are stored once.
    const key = t
      .normalize("NFD")
      .replace(/[\p{M}'’ʼ`]/gu, "")
      .toLowerCase();
    if (!out.has(key)) out.set(key, t);
  }
  return [...out.values()].join("|");
};
const num = (v, d) => String(Number(Number(v).toFixed(d)));

/** GeoNames' transliteration where the reports' spelling is another one; shown on the page. */
const DISPLAY = {
  687700: "Zaporizhzhia",
  515012: "Oryol",
  689558: "Vinnytsia",
  700569: "Mykolaiv",
  519336: "Veliky Novgorod",
};

/** Names reports use and neither source has. */
const EXTRA = {
  "UA.11": ["Крым", "Крим"],
  "UA.13": ["Киевская область", "Київська область", "Kyiv Oblast"],
  "RU.47": ["Подмосковье", "Підмосков'я", "Moscow Oblast"],
  501175: ["Rostov", "Ростов"],
};

const rows = [];
/** id, country, region code, type, lat, lon, population, names. */
const add = (r) => rows.push(r.join("\t"));

/**
 * A city's former names are names of many villages today: "Oleksandrivka" is also Donetsk in GeoNames,
 * and a village of that name must not end up there. An alternate name of a larger town is kept when
 * its consonants are the town's, or when reports still use it.
 */
const STILL_USED = new Set(
  "Красноармейск,Артемовск,Артёмовск,Дзержинск,Кировоград,Кіровоград,Kirovohrad,Бендер-Аббас,Чжухай,Constantinople".split(
    ",",
  ),
);
const LATIN = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  ґ: "g",
  д: "d",
  е: "e",
  є: "e",
  ж: "z",
  з: "z",
  и: "i",
  і: "i",
  ї: "i",
  й: "i",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "k",
  ц: "ts",
  ч: "x",
  ш: "s",
  щ: "s",
  ы: "i",
  э: "e",
  ю: "u",
  я: "a",
  ь: "",
  ъ: "",
};
const bones = (name) =>
  [...name.toLowerCase()]
    .map((c) => LATIN[c] ?? c)
    .join("")
    .normalize("NFD")
    .replace(/[^a-z]/g, "")
    .replace(/kh/g, "k")
    .replace(/zh/g, "z")
    .replace(/s?ch|cz|č/g, "x")
    .replace(/c/g, "k")
    .replace(/sh/g, "s")
    .replace(/h/g, "g")
    .replace(/[aeiouyjw]/g, "")
    .replace(/(.)\1+/g, "$1");
function distance(a, b) {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
const sameName = (name, alt) => {
  const [a, b] = [bones(name), bones(alt)];
  return (
    STILL_USED.has(alt.trim()) ||
    (a.length > 3 && b.startsWith(a)) ||
    distance(a, b) <= Math.floor(Math.max(a.length, b.length) / 3)
  );
};

const TYPE = (cls, code) =>
  cls === "P" && !/^PPL(?:Q|H|W|CH)$/.test(code)
    ? code === "PPLX"
      ? "quarter"
      : "town"
    : code === "ADM2"
      ? "district"
      : code === "AIRB" || code === "AIRF" || code === "AIRP"
        ? "airfield"
        : undefined;

const seen = new Set();
function geonames(text, keep) {
  for (const line of text.split("\n")) {
    const f = line.split("\t");
    if (f.length < 15) continue;
    const [id, name, ascii, alt, lat, lon, cls, code, country] = f;
    const pop = Number(f[14]) || 0;
    const type = TYPE(cls, code);
    if (!type || seen.has(id) || !keep(type, pop, f[10], country)) continue;
    seen.add(id);
    const alts = alt.split(",").filter((a) => pop < 12_000 || sameName(name, a));
    const all = pop >= (country === "UA" || country === "RU" ? 5_000 : 200_000);
    add([
      id,
      country,
      f[10],
      type,
      num(lat, 3),
      num(lon, 3),
      pop,
      clean([
        DISPLAY[id],
        name,
        ascii,
        ...(EXTRA[id] ?? []),
        ...(all ? alts : alts.filter((a) => CYRILLIC.test(a))),
      ]),
    ]);
  }
}
/** Russian regions next to Ukraine, where a village is named in reports: every settlement is kept. */
const BORDER = new Set(["09", "10", "41", "86", "61", "38"]);
geonames(read("UA.txt"), () => true);
geonames(
  read("RU.txt"),
  (type, pop, region) =>
    (type === "town" && (pop >= 1000 || BORDER.has(region))) ||
    type === "airfield" ||
    (type === "district" && BORDER.has(region)),
);
geonames(read("cities500.txt"), (type, pop) => type === "town" && pop >= 30_000);

// --- Regions and countries (names from Natural Earth, which has them in Russian and Ukrainian). ---

const countries = JSON.parse(read("ne_50m_admin_0_countries.geojson")).features;
const states = JSON.parse(read("ne_10m_admin_1_states_provinces.geojson")).features;
const polygons = (g) => (g.type === "MultiPolygon" ? g.coordinates : [g.coordinates]);
const iso2 = (p) => (/^[A-Z]{2}$/.test(p.ISO_A2_EH) ? p.ISO_A2_EH : p.ISO_A2);
const isCrimea = (p) => p.gn_a1_code === "UA.11" || p.gn_a1_code === "UA.20";

for (const { properties: p } of states) {
  const [country, code] = (p.gn_a1_code ?? "").split(".");
  if (!country || !code || p.latitude == null) continue;
  const names = [
    isCrimea(p) ? p.name : (p.name_en ?? p.name),
    p.name_en,
    p.name,
    p.name_ru,
    p.name_uk,
    p.gn_name,
    p.woe_name,
  ];
  names.push(...(p.name_alt ?? "").split("|"), ...(EXTRA[p.gn_a1_code] ?? []));
  add([
    `r:${p.gn_a1_code}`,
    country,
    code,
    "region",
    num(p.latitude, 2),
    num(p.longitude, 2),
    0,
    clean(names),
  ]);
}
for (const { properties: p } of countries) {
  const c = iso2(p);
  if (!/^[A-Z]{2}$/.test(c)) continue;
  const names = [p.NAME, p.NAME_LONG, p.NAME_EN, p.NAME_RU, p.NAME_UK, p.FORMAL_EN];
  add([`c:${c}`, c, "", "country", num(p.LABEL_Y, 1), num(p.LABEL_X, 1), 0, clean(names)]);
}
writeFileSync(join(root, "src/shared/infra/incidents/gazetteer.txt"), rows.join("\n") + "\n");

// --- Outlines. ---

/** Douglas-Peucker on one ring, in degrees. */
function simplify(ring, tolerance) {
  const keep = new Uint8Array(ring.length);
  keep[0] = keep[ring.length - 1] = 1;
  // A closed ring starts and ends in one point: split it at the point farthest from there.
  let far = 0;
  let best = -1;
  ring.forEach(([x, y], i) => {
    const d = (x - ring[0][0]) ** 2 + (y - ring[0][1]) ** 2;
    if (d > best) [best, far] = [d, i];
  });
  keep[far] = 1;
  const stack = [
    [0, far],
    [far, ring.length - 1],
  ];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = ring[a];
    const dx = ring[b][0] - ax;
    const dy = ring[b][1] - ay;
    const len = Math.hypot(dx, dy) || 1e-9;
    let at = -1;
    let max = tolerance;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * (ring[i][0] - ax) - dx * (ring[i][1] - ay)) / len;
      if (d > max) [max, at] = [d, i];
    }
    if (at < 0) continue;
    keep[at] = 1;
    stack.push([a, at], [at, b]);
  }
  return ring.filter((_, i) => keep[i]);
}
const area = (r) =>
  Math.abs(
    r.reduce((s, [x, y], i) => s + x * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * y, 0),
  ) / 2;
const inside = (ring, x, y) => {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i];
    const [d, e] = ring[j];
    if (b > y !== e > y && x < ((d - a) * (y - b)) / (e - b) + a) hit = !hit;
  }
  return hit;
};
/** Outer rings and holes as flat [lon, lat, lon, lat, ...] lists. */
const rings = (polys, tolerance, smallest, digits) =>
  polys.flatMap((poly) =>
    poly
      .filter((r) => area(r) >= smallest)
      .map((r) => simplify(r, tolerance).flatMap((p) => p.map((v) => Number(v.toFixed(digits)))))
      .filter((r) => r.length >= 8),
  );

const outlines = countries
  .filter((f) => f.properties.NAME !== "Antarctica")
  .map((f) => {
    const p = f.properties;
    const polys = polygons(f.geometry).filter(
      (poly) => p.ADM0_A3 !== "RUS" || !inside(poly[0], 34.1, 45.2),
    );
    return { id: iso2(p), name: p.NAME_EN, rings: rings(polys, 0.04, 0.02, 2) };
  })
  .filter((c) => c.rings.length);
const near = states.filter((f) => ["UKR", "RUS"].includes(f.properties.adm0_a3));
const crimea = near.filter((f) => isCrimea(f.properties));
const geometry = {
  countries: outlines,
  disputed: rings(
    crimea.flatMap((f) => polygons(f.geometry)),
    0.015,
    0.005,
    3,
  ),
  regions: near.map((f) => ({
    id: f.properties.gn_a1_code,
    name: f.properties.name_en ?? f.properties.name,
    rings: rings(polygons(f.geometry), f.properties.longitude < 60 ? 0.02 : 0.15, 0.01, 2),
  })),
};
writeFileSync(join(root, "src/shared/ui/map/geometry.json"), JSON.stringify(geometry) + "\n");
console.log(`${rows.length} places, ${outlines.length} countries, ${near.length} regions`);
