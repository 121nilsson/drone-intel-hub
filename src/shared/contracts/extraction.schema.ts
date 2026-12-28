import { z } from "zod";
import { keysOf, restateKey } from "@/entities/drone/extraction-gates";
import { EVENT_KINDS, organizationKey, type ExtractedSpec } from "@/entities/drone/types";
import { REPLY_LISTS, type ReplyItems, type ReplyList } from "@/entities/drone/reply-items";
import { countryCode } from "@/entities/normalization/country";
import extractionPrompt from "./extraction-prompt.json";

const confidence = z.coerce.number().finite().min(0).max(1);

/**
 * Models follow the prompt's `field|null` convention and also emit "" for "unknown", so both read
 * as absent. Everything below is tolerant at the boundary: one malformed field or array item is
 * dropped rather than failing the whole extraction, because a failed parse throws away every
 * valid fact in the same reply.
 */
const blank = (v: unknown) => (v === null || (typeof v === "string" && !v.trim()) ? undefined : v);

const optionalText = z.preprocess(blank, z.string().trim().min(1).optional());

/** Absent on null/blank, and on a value that fails `schema` (e.g. "Russian Federation" as ISO2). */
const lenient = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(blank, schema.optional()).catch(undefined);

/** Keeps the items that parse and drops the rest; a lone item or null is accepted too. */
const lenientArray = <T extends z.ZodTypeAny>(item: T) =>
  z
    .preprocess(
      (v) => (Array.isArray(v) ? v : v === null || v === undefined ? [] : [v]),
      z.array(z.unknown()),
    )
    .catch([])
    .transform((items) =>
      items.flatMap((i): z.output<T>[] => {
        const r = item.safeParse(i);
        return r.success ? [r.data as z.output<T>] : [];
      }),
    );

const textList = (max: number) => lenientArray(z.string().trim().min(1).max(max));

/** "Japan", "UK" and "Russian Federation" become JP, GB and RU before the length check drops them. */
const toCountry = (v: unknown) => (typeof v === "string" ? countryCode(v) : v);
const country = (fallback: string) =>
  z
    .preprocess((v) => toCountry(blank(v)), z.string().trim().max(8).default(fallback))
    .catch(fallback);
const optionalCountry = lenient(z.preprocess(toCountry, z.string().trim().max(8)));
const countryList = lenientArray(
  z.preprocess(toCountry, z.string().trim().min(1).max(8)),
).transform((codes) => [...new Set(codes)]);

const DOMAINS = ["Air", "Land", "Sea", "Multi"] as const;
const domain = z
  .preprocess((v) => {
    if (typeof v !== "string" || !v.trim()) return undefined;
    const t = v.trim().toLowerCase();
    return DOMAINS.find((d) => d.toLowerCase() === t);
  }, z.enum(DOMAINS).optional())
  .catch(undefined);

/**
 * Model keys arrive as free text: "Range", "speedMax", even "target_capability'," with the quote
 * that birthed it sitting in a live dossier. Canonical form is lowercase snake_case so variant
 * spellings merge into one spec and punctuation noise cannot fork a key. A key that reduces to
 * nothing keeps its original text rather than dropping the fact.
 */
const normalizeSpecKey = (v: unknown) => {
  if (typeof v !== "string") return v;
  const cleaned = v
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/_{2,}/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || v.trim();
};

/** A list item with the first of its other names for a field moved to the one the schema reads. */
function renamed(v: unknown, names: Readonly<Record<string, readonly string[]>>): unknown {
  if (!v || typeof v !== "object" || Array.isArray(v)) return v;
  const item = { ...(v as Record<string, unknown>) };
  for (const [field, others] of Object.entries(names)) {
    if (blank(item[field]) !== undefined) continue;
    const other = others.find((o) => blank(item[o]) !== undefined);
    if (other) item[field] = item[other];
  }
  return item;
}

/**
 * The prompt never names the fields of these lists, so a model picks its own: in 43 replies of
 * 2026-12-25 a part was called `name` in 43 of 45, and the quote `quote` or `evidenceQuote` in 17
 * of 95 events, which were all dropped for it.
 */
const QUOTE = { evidence: ["quote", "evidenceQuote"] } as const;
const quoted = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => renamed(v, QUOTE), schema);

// Parses model output only (AIExtractionSchema in openai-compatible-ai.ts): a reply cannot supply
// ruleIds or matchedVia, which only the heuristic path sets.
export const ExtractedSpecSchema = z.preprocess(
  // `label` is display text; a model that gives only `key` has still reported the fact.
  (v) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return v;
    const spec = renamed(v, QUOTE) as Record<string, unknown>;
    if (!spec["label"]) spec["label"] = spec["key"];
    spec["key"] = normalizeSpecKey(spec["key"]);
    return spec;
  },
  z.object({
    key: z.string().trim().min(1).max(100),
    label: z.string().trim().min(1).max(160),
    value: z.union([z.string().max(2_000), z.number().finite()]),
    unit: optionalText,
    semantic: optionalText,
    raw: optionalText,
    evidence: lenient(z.string().trim().min(1).max(1_000)),
    contextAnchor: lenient(z.string().trim().min(1).max(1_000)),
  }),
);

export const SupplyComponentSchema = z.preprocess(
  (v) => renamed(v, { ...QUOTE, part: ["component", "name"] }),
  z.object({
    part: z.string().trim().min(1).max(200),
    manufacturer: z.preprocess(blank, z.string().trim().max(200).default("Unknown")),
    origin: country("??"),
    category: optionalText,
    model: optionalText,
    evidence: lenient(z.string().trim().min(1).max(1_000)),
    confidence: lenient(confidence),
  }),
);

export const PayloadObservationSchema = quoted(
  z.object({
    name: z.string().trim().min(1).max(200),
    category: optionalText,
    quantity: lenient(z.coerce.number().int().positive()),
    weightKg: lenient(z.coerce.number().finite().positive()),
    evidence: lenient(z.string().trim().min(1).max(1_000)),
    confidence: lenient(confidence),
  }),
);

const SENSOR_CATEGORIES = ["camera", "eo", "ir", "thermal", "radar", "lidar", "other"] as const;

export const SensorObservationSchema = quoted(
  z.object({
    name: z.string().trim().min(1).max(200),
    category: z
      .preprocess(
        (v) => (typeof v === "string" ? v.trim().toLowerCase() : v),
        z.enum(SENSOR_CATEGORIES),
      )
      .catch("other"),
    model: optionalText,
    manufacturer: optionalText,
    quantity: lenient(z.coerce.number().int().positive()),
    evidence: lenient(z.string().trim().min(1).max(1_000)),
    confidence: lenient(confidence),
  }),
);

/** An event with no quote cannot be checked against the post, so it is no event. */
export const ReportedEventSchema = quoted(
  z.object({
    kind: z
      .preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.enum(EVENT_KINDS))
      .catch("other"),
    date: lenient(z.string().trim().min(1).max(100)),
    place: lenient(z.string().trim().min(1).max(200)),
    country: optionalCountry,
    evidence: z.string().trim().min(1).max(1_000),
    confidence: lenient(confidence),
  }),
);

/** The passage behind one field; whether it stands in the post is checked by the evidence brake. */
const passage = lenient(z.string().trim().min(1).max(1_000));

export const DetectedSystemSchema = z.object({
  name: z.string().trim().min(1).max(200),
  matchId: optionalText,
  variantOf: optionalText,
  variantOfEvidence: passage,
});

/** A bare string in systems[] is a system name. */
const detectedSystem = z.preprocess(
  (v) => (typeof v === "string" ? { name: v } : v),
  DetectedSystemSchema,
);

export const SystemExtractionSchema = DetectedSystemSchema.extend({
  aliases: textList(200),
  domain,
  origin: optionalCountry,
  manufacturer: lenient(z.string().trim().max(200)),
  manufacturerEvidence: passage,
  operators: countryList,
  propulsion: lenient(z.string().trim().max(200)),
  installation: lenient(z.string().trim().max(200)),
  guidance: textList(120),
  specs: lenientArray(ExtractedSpecSchema),
  rfBands: textList(160),
  components: lenientArray(SupplyComponentSchema),
  payloads: lenientArray(PayloadObservationSchema),
  sensors: lenientArray(SensorObservationSchema),
  events: lenientArray(ReportedEventSchema),
  confidence: z.preprocess(blank, confidence.default(0)),
  rationale: lenient(z.string().max(2_000)),
  /** Set by withFiledReadings; it only makes a reading easier to take figures back from. */
  topLevel: lenient(z.literal(true)),
});

/** What makes a `systems[]` entry a reading of that system and not only its name. */
const FACT_LISTS = ["specs", "rfBands", "components", "payloads", "sensors", "events"] as const;
/** The lists the primary system's reading is put together from. */
const TOP_LISTS = [...FACT_LISTS, "guidance"] as const;

type Fields = Record<string, unknown>;
const record = (v: unknown): Fields | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Fields) : undefined;
const listed = (v: unknown): unknown[] =>
  Array.isArray(v) ? v : blank(v) === undefined ? [] : [v];
/** The fields that say something, so that an empty one hides nothing said elsewhere. */
const filled = (v: Fields): Fields =>
  Object.fromEntries(
    Object.entries(v).filter(([, x]) => !(Array.isArray(x) && !x.length) && blank(x) !== undefined),
  );

/** One fact as a key, so that the same one stated in two places of a reply is taken once. */
const factKey = (list: string, item: unknown): string => {
  const spec = list === "specs" ? ExtractedSpecSchema.safeParse(item) : undefined;
  return spec?.success ? restateKey(spec.data as ExtractedSpec) : JSON.stringify(item);
};

/** `more` added to `mine`, less what `mine` or `others` already state. */
const withMissing = (list: string, mine: unknown[], more: unknown[], others: unknown[] = []) => {
  const held = new Set([...mine, ...others].map((item) => factKey(list, item)));
  return [...mine, ...more.filter((item) => !held.has(factKey(list, item)))];
};

/** The entries of `systems[]`; a bare string is a name. */
const systemEntries = (top: Fields): Fields[] =>
  listed(top["systems"]).flatMap((v): Fields[] => {
    const entry = typeof v === "string" ? { name: v } : record(v);
    return entry ? [entry] : [];
  });
const nameKeys = (names: unknown[]) =>
  names.flatMap((name) => (typeof name === "string" ? keysOf({ name }) : []));
const makerKey = (s: Fields) => {
  const maker = blank(s["manufacturer"]);
  return typeof maker === "string" ? organizationKey(maker) : undefined;
};
const statesFacts = (s: Fields) => FACT_LISTS.some((list) => listed(s[list]).length > 0);

/**
 * The entry of the system the top level is about: by its name, by its id, or where one side's name
 * is among the other's aliases. Never by an alias of both: "Geran" is one of Geran-2 and Geran-3.
 */
function primaryEntry(top: Fields, entries: Fields[]): Fields | undefined {
  const names = (s: Fields) => nameKeys([s["name"]]);
  const aliases = (s: Fields) => nameKeys(listed(s["aliases"]));
  const shared = (x: string[], y: string[]) => x.some((k) => y.includes(k));
  const id = blank(top["matchId"]);
  return (
    entries.find((s) => shared(names(s), names(top))) ??
    entries.find((s) => id !== undefined && s["matchId"] === id) ??
    entries.find((s) => shared(names(s), aliases(top)) || shared(aliases(s), names(top)))
  );
}

/**
 * A reply that filed its readings per system under `systems`, with them where the schema reads them.
 *
 * Asked not to think, DeepSeek V4.1 Flash did that in 14 of 20 replies on long posts (December
 * 2026) and left `systemExtractions` out; what it said of every system but the primary was then
 * dropped without a trace. In the ten asked the way production asks, 84 of 106 known figures got
 * through before this and 96 with it.
 *
 * Only for a reply that names its primary system and has no `systemExtractions`, and only the
 * entries that state something. One that gives no confidence has the reply's: the default of 0
 * would discard it.
 *
 * The primary always gets a reading, or another system's could pass for the whole post's. It is the
 * one withPrimarySlice (extraction-gates.ts) would make from the top level, on the same terms: no
 * figure another entry states, and `topLevel`, so that the other tier's reading can take a figure
 * back. Added is what its own entry says; the top level gets that too, since a post that is not
 * split by system is read from there. Its aliases show that the catalogue has it under another name;
 * one that another entry goes by too ("Geran") would join the two.
 */
function withFiledReadings(reply: unknown): unknown {
  const top = record(reply);
  if (!top || blank(top["name"]) === undefined || listed(top["systemExtractions"]).length)
    return reply;
  const entries = systemEntries(top);
  if (!entries.some(statesFacts)) return reply;
  const own = primaryEntry(top, entries);
  const others = entries
    .filter((s) => s !== own && statesFacts(s))
    .map((s): Fields => ({ confidence: top["confidence"], ...filled(s) }));
  const whole: Fields = { ...top };
  const taken = new Set(
    entries.filter((s) => s !== own).flatMap((s) => nameKeys([s["name"], ...listed(s["aliases"])])),
  );
  const primary: Fields = {
    ...own,
    ...filled(top),
    aliases: [...new Set([...listed(top["aliases"]), ...listed(own?.["aliases"])])].filter(
      (alias) => !nameKeys([alias]).some((k) => taken.has(k)),
    ),
    topLevel: true,
  };
  // The quote of the level that names the maker taken: the other level's may be for another maker.
  const maker = makerKey(primary);
  primary["manufacturerEvidence"] = [top, own ?? {}].find(
    (r) => maker && makerKey(r) === maker && blank(r["manufacturerEvidence"]) !== undefined,
  )?.["manufacturerEvidence"];
  for (const list of TOP_LISTS) {
    const said = listed(own?.[list]);
    whole[list] = withMissing(list, listed(top[list]), said);
    primary[list] = withMissing(
      list,
      said,
      listed(top[list]),
      others.flatMap((s) => listed(s[list])),
    );
  }
  return { ...whole, systemExtractions: [primary, ...others] };
}

const ReplySchema = z.object({
  name: lenient(z.string().trim().min(1).max(200)),
  aliases: textList(200),
  domain,
  origin: optionalCountry,
  manufacturer: lenient(z.string().trim().max(200)),
  manufacturerEvidence: passage,
  operators: countryList,
  propulsion: lenient(z.string().trim().max(200)),
  installation: lenient(z.string().trim().max(200)),
  guidance: textList(120),
  specs: lenientArray(ExtractedSpecSchema),
  rfBands: textList(160),
  systems: lenientArray(detectedSystem),
  systemExtractions: lenientArray(SystemExtractionSchema),
  components: lenientArray(SupplyComponentSchema),
  payloads: lenientArray(PayloadObservationSchema),
  sensors: lenientArray(SensorObservationSchema),
  matchId: lenient(z.string().trim().min(1).max(200)),
  confidence: z.preprocess(blank, confidence.default(0)),
  rationale: z.preprocess(blank, z.string().max(2_000).default("")).catch(""),
});

export const AIExtractionSchema = z.preprocess(withFiledReadings, ReplySchema);

const ITEM_SCHEMA: Readonly<Record<ReplyList, z.ZodTypeAny>> = {
  specs: ExtractedSpecSchema,
  components: SupplyComponentSchema,
  payloads: PayloadObservationSchema,
  sensors: SensorObservationSchema,
  events: ReportedEventSchema,
  systems: detectedSystem,
  systemExtractions: SystemExtractionSchema,
};

/**
 * How many items each list of a reply holds, at the top and under each system, and how many of them
 * the schema above drops. Read from the reply itself, since the parsed one no longer has them.
 */
export function countReplyItems(reply: unknown): ReplyItems {
  const out: ReplyItems = {};
  const top = record(reply);
  // What a system lists goes with it when the system itself cannot be read.
  const count = (part: Record<string, unknown> | undefined, lost: boolean) => {
    for (const list of REPLY_LISTS)
      for (const item of listed(part?.[list])) {
        const n = (out[list] ??= { listed: 0, dropped: 0 });
        n.listed++;
        if (lost || !ITEM_SCHEMA[list].safeParse(item).success) n.dropped++;
      }
  };
  count(top, false);
  for (const system of listed(top?.["systemExtractions"]))
    count(record(system), !SystemExtractionSchema.safeParse(system).success);
  // Readings filed under `systems` instead: kept by withFiledReadings, or lost with all they list.
  if (top && !listed(top["systemExtractions"]).length) {
    const kept = withFiledReadings(reply) !== reply;
    for (const system of systemEntries(top).filter(statesFacts))
      count(system, !kept || !SystemExtractionSchema.safeParse(system).success);
  }
  return out;
}

export const EXTRACTION_SCHEMA_VERSION = 2;
export const EXTRACTION_PROMPT_VERSION = extractionPrompt.version;
/** fnv1a of the system prompt. A prompt edit must bump both version and hash (prompt guard test). */
export const EXTRACTION_PROMPT_HASH = extractionPrompt.hash;

export const ProcurementExtractionSchema = z.object({
  company: z.string().trim().min(1).max(200),
  country: country(""),
  amount: optionalText,
  currency: optionalText,
  program: optionalText,
  product: optionalText,
  customer: optionalText,
  announcedAt: optionalText,
  notes: lenient(z.string().trim().max(2_000)),
});
