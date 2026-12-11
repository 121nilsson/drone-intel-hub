/**
 * Storage-related environment, read in one place. Code that needs to know whether a database is
 * configured asks the `StorageBackend` (storage/backend.server.ts); only the adapters that open a
 * connection read a URL, and they read it here.
 */
export interface StorageEnv {
  databaseUrl: string | undefined;
  supabaseUrl: string | undefined;
  supabaseServiceRoleKey: string | undefined;
  migrationsDir: string | undefined;
}

/** USD per million tokens for one model. */
export interface ModelPrice {
  input: number;
  output: number;
}

let warnedPrices = false;

/**
 * The owner's price table, from AI_PRICES as JSON: `{"<model id>": {"input": 0.2, "output": 0.6}}`,
 * USD per million tokens. A key may also be `<provider>:<model id>` for a model sold by two
 * providers at different prices. Prices differ per provider and change, so the code holds none: a
 * model absent here has no price and the report says so. An entry that is not two non-negative
 * numbers is dropped, never repaired.
 */
export function aiPrices(): Record<string, ModelPrice> {
  const raw = process.env["AI_PRICES"]?.trim();
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    if (!warnedPrices) console.warn("[config] AI_PRICES is not valid JSON; no prices are set");
    warnedPrices = true;
    return {};
  }
  const out: Record<string, ModelPrice> = {};
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out;
  for (const [model, v] of Object.entries(parsed as Record<string, unknown>)) {
    const p = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
    const input = p["input"];
    const output = p["output"];
    if (
      typeof input === "number" &&
      typeof output === "number" &&
      Number.isFinite(input) &&
      Number.isFinite(output) &&
      input >= 0 &&
      output >= 0
    )
      out[model] = { input, output };
  }
  return out;
}

/** Read at call time, not import time: tests and the migration job set these after import. */
export function storageEnv(): StorageEnv {
  return {
    databaseUrl: process.env["DATABASE_URL"] || undefined,
    supabaseUrl: process.env["SUPABASE_URL"] || undefined,
    supabaseServiceRoleKey: process.env["SUPABASE_SERVICE_ROLE_KEY"] || undefined,
    migrationsDir: process.env["MIGRATIONS_DIR"] || undefined,
  };
}

/** The web search provider settings; both unset means no provider (gap collection skips). */
export interface SearchEnv {
  braveApiKey: string | undefined;
  searxngUrl: string | undefined;
}

export function searchEnv(): SearchEnv {
  return {
    braveApiKey: process.env["BRAVE_SEARCH_API_KEY"]?.trim() || undefined,
    searxngUrl: process.env["SEARXNG_URL"]?.trim() || undefined,
  };
}

const DEFAULT_GAP_DAILY_SEARCHES = 40;

/** Searches the gap-collection loop may run in a day (GAP_DAILY_SEARCHES, default 40). */
export function gapDailySearches(): number {
  const raw = process.env["GAP_DAILY_SEARCHES"]?.trim();
  if (!raw) return DEFAULT_GAP_DAILY_SEARCHES;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, 1000) : DEFAULT_GAP_DAILY_SEARCHES;
}
