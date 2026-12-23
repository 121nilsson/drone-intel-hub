import { LEDGER_STATES, type LedgerNarrowing } from "@/shared/contracts/ledger-repo";
import { AUTONOMY_EVENT_KINDS } from "@/shared/contracts/verification";

/** Input checks for the ledger page's server functions. Pure, so a test can reach them. */

export interface LedgerPageInput extends LedgerNarrowing {
  actions?: string[];
  target?: string;
  before?: string;
  limit: number;
}

const KINDS: ReadonlySet<string> = new Set(AUTONOMY_EVENT_KINDS);

const obj = (d: unknown): Record<string, unknown> =>
  d && typeof d === "object" ? (d as Record<string, unknown>) : {};

const shortString = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;

export function checkLedgerTarget(d: unknown): { target?: string } {
  const target = shortString(obj(d)["target"], 200);
  return target ? { target } : {};
}

/** Only known narrowings pass; anything else is left out rather than guessed at. */
function narrowing(o: Record<string, unknown>): LedgerNarrowing {
  const loop = shortString(o["loop"], 200);
  const state = LEDGER_STATES.find((s) => s === o["state"]);
  return {
    ...(loop ? { loop } : {}),
    ...(state ? { state } : {}),
    ...(o["changesOnly"] === true ? { changesOnly: true } : {}),
  };
}

export function checkLedgerCounts(d: unknown): LedgerNarrowing & { target?: string } {
  return { ...checkLedgerTarget(d), ...narrowing(obj(d)) };
}

/** The reader's time zone decides which day a run belongs to; an unknown one is read as UTC. */
export function checkLedgerFacets(d: unknown): { timeZone: string; target?: string } {
  let timeZone = shortString(obj(d)["timeZone"], 60) ?? "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone });
  } catch {
    timeZone = "UTC";
  }
  return { timeZone, ...checkLedgerTarget(d) };
}

/** The start of a window the Briefing counts over: an ISO time, nothing else is accepted. */
export function checkLedgerWindow(d: unknown): { since: string } {
  const since = shortString(obj(d)["since"], 40);
  const t = since ? Date.parse(since) : NaN;
  if (!since || !Number.isFinite(t)) throw new Error("since must be an ISO time");
  return { since: new Date(t).toISOString() };
}

export function checkLedgerPage(d: unknown): LedgerPageInput {
  const o = obj(d);
  const raw = Array.isArray(o["actions"]) ? o["actions"] : [];
  const actions = raw.filter((a): a is string => typeof a === "string" && KINDS.has(a));
  if (raw.length > 0 && actions.length !== raw.length) throw new Error("Unknown event kind");
  const n = Math.floor(Number(o["limit"]));
  const target = shortString(o["target"], 200);
  const before = shortString(o["before"], 100);
  return {
    ...(actions.length ? { actions } : {}),
    ...(target ? { target } : {}),
    ...(before ? { before } : {}),
    ...narrowing(o),
    limit: Number.isFinite(n) ? Math.min(Math.max(n, 1), 200) : 50,
  };
}
