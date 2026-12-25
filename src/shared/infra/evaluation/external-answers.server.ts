import type { Drone } from "@/entities/drone/types";
import type {
  ExternalAnswersStatus,
  ExternalAnswerView,
  ExternalProbeTally,
} from "@/shared/contracts/external-answers";
import type { ExternalAnswerRow } from "@/shared/contracts/evaluation-repo";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { catalogueOf } from "@/shared/infra/catalog-view";
import { serverServices } from "@/shared/infra/server-services.server";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import {
  CLASS_DEPTH,
  EXTERNAL_ACTOR,
  EXTERNAL_TARGET,
  POSTS_PER_ITEM,
  WIKIDATA_ITEM_URL,
  WIKIDATA_PROPERTIES,
  analystRejected,
  describeEntry,
  entryNames,
  isDroneClass,
  isExternalFixture,
  matchItem,
  nameIndex,
  pairKey,
  parseWikidataEntity,
  planFixtures,
  pointers,
  propertyLabel,
  stillStated,
  superclassesOf,
  unknownClasses,
  type ExternalFixture,
  type MatchResult,
  type WikidataItem,
} from "./external-answers";
import { externalProbeTally } from "./probes-report.server";
import {
  CLASS_BATCH,
  ENTITY_BATCH,
  SEARCH_BATCH,
  WikidataRateLimitedError,
  WikidataTooLargeError,
  wikidataClient,
  type WikidataClient,
} from "./wikidata.server";
import { phoneticKey } from "@/entities/drone/name-key";

/**
 * The nightly loop `evaluation:external` (switch `external_answers`): the server side of
 * external-answers.ts. In order: the names of the whole catalogue are searched on Wikidata, a few
 * hundred in a query, the items found and the items of the answers in force are read, every answer in force whose
 * reason has stopped holding is withdrawn, and new answers are added up to the run's cap. Each
 * addition and withdrawal is one ledger event; the stored answer is the state.
 *
 * It never reads `verification_audit`, the audit seed set or the frozen holdout, and no verdict is
 * an answer: the value and the name are Wikidata's, the catalogue's claim only points at a post.
 */

export const EXTERNAL_ANSWERS_SWITCH = "external_answers" as const;
/** The most answers a run may add once the cap has grown (it starts at 1, loop-cap.ts). */
export const EXTERNAL_CAP_MAX = 40;
const TEXT_BATCH = 150;

export interface ExternalRunReport {
  ran: boolean;
  reason: string;
  searched: number;
  items: number;
  matched: number;
  added: string[];
  withdrawn: string[];
  cap: number;
  /** Calls that failed; the items they would have read are neither matched nor withdrawn. */
  failures: number;
  /** Work was waiting and something other than the run's own cap stopped it. */
  cutShort?: boolean;
}

const skipped = (reason: string): ExternalRunReport => ({
  ran: false,
  reason,
  searched: 0,
  items: 0,
  matched: 0,
  added: [],
  withdrawn: [],
  cap: 0,
  failures: 0,
});

const chunks = <T>(xs: readonly T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
};

/**
 * The client, answering "limited" for every call after the first one Wikidata limited: each further
 * call would wait and fail too.
 */
function stopAtLimit(client: WikidataClient): { client: WikidataClient; limited: () => boolean } {
  let limit: WikidataRateLimitedError | undefined;
  const guard = async <T>(call: () => Promise<T>): Promise<T> => {
    if (limit) throw limit;
    try {
      return await call();
    } catch (e) {
      if (e instanceof WikidataRateLimitedError) {
        limit = e;
        console.error("[evaluation:external] Wikidata is limiting requests; the run stops asking");
      }
      throw e;
    }
  };
  return {
    client: {
      search: (names) => guard(() => client.search(names)),
      entities: (ids, props) => guard(() => client.entities(ids, props)),
    },
    limited: () => !!limit,
  };
}

/**
 * The ways a name is written that all give the catalogue's key: "Orlan-10", "Orlan 10", "Orlan10". The
 * query matches letter by letter, so each is asked for. One that differs in its capitals is not.
 */
export function spellings(name: string): string[] {
  const n = name.trim().replace(/\s+/g, " ");
  const out = new Set([n]);
  for (const sep of ["", "-", " "])
    out.add(n.replace(/(?<=\p{L})[\s-]?(?=\d)|(?<=\d)-(?=\p{L})/gu, sep));
  for (const s of [...out])
    for (const sep of ["-", " "]) out.add(s.replace(/(?<=\p{L})[\s-](?=\p{L})/gu, sep));
  return [...out];
}

/** The catalogue in batches whose names fit one query. Only a name that could match is asked for. */
function searchBatches(catalogue: readonly Drone[], index: ReturnType<typeof nameIndex>) {
  const out: { entries: Drone[]; names: Set<string> }[] = [];
  for (const d of [...catalogue].sort((a, b) => a.id.localeCompare(b.id))) {
    const names = entryNames(d)
      .filter((n) => index.has(phoneticKey(n)))
      .flatMap(spellings);
    let batch = out.at(-1);
    if (!batch || batch.names.size + names.length > SEARCH_BATCH)
      out.push((batch = { entries: [], names: new Set() }));
    batch.entries.push(d);
    for (const n of names) batch.names.add(n);
  }
  return out;
}

const stored = (rows: readonly ExternalAnswerRow[]) =>
  rows.flatMap((r) => (isExternalFixture(r.fixture) ? [{ row: r, fx: r.fixture }] : []));

interface Reads {
  items: Map<string, WikidataItem | undefined>;
  /** Item ids whose read failed: unknown, so neither matched nor withdrawn. */
  unread: Set<string>;
  /**
   * A class or manufacturer read failed: an item may then fail to match for want of it, which is
   * silence, not Wikidata saying otherwise. No answer is withdrawn for not matching in such a run.
   */
  partial: boolean;
  parents: Map<string, string[]>;
  makers: Map<string, string>;
  failures: number;
}

/**
 * One `wbgetentities` read. An answer over the body cap is split in halves down to single ids; an
 * entity too large alone (a country, a whole class tree) is left unread, as is every id of a call
 * that failed otherwise. Unread is never "Wikidata says it is gone".
 */
async function readSplit(
  client: WikidataClient,
  ids: readonly string[],
  props: Parameters<WikidataClient["entities"]>[1],
): Promise<{ entities: Record<string, unknown>; unread: Set<string>; failures: number }> {
  try {
    return { entities: await client.entities(ids, props), unread: new Set(), failures: 0 };
  } catch (e) {
    if (e instanceof WikidataTooLargeError && ids.length > 1) {
      const half = Math.ceil(ids.length / 2);
      const a = await readSplit(client, ids.slice(0, half), props);
      const b = await readSplit(client, ids.slice(half), props);
      return {
        entities: { ...a.entities, ...b.entities },
        unread: new Set([...a.unread, ...b.unread]),
        failures: a.failures + b.failures,
      };
    }
    if (!(e instanceof WikidataTooLargeError))
      console.error("[evaluation:external] could not read from Wikidata", e);
    return {
      entities: {},
      unread: new Set(ids),
      failures: e instanceof WikidataTooLargeError ? 0 : 1,
    };
  }
}

/**
 * Read items, then the superclasses (up to CLASS_DEPTH steps) of those the search did not already
 * find by class, then their makers' labels.
 */
async function readItems(
  client: WikidataClient,
  ids: readonly string[],
  classed: ReadonlySet<string>,
): Promise<Reads> {
  const r: Reads = {
    items: new Map(),
    unread: new Set(),
    partial: false,
    parents: new Map(),
    makers: new Map(),
    failures: 0,
  };
  for (const batch of chunks([...new Set(ids)], ENTITY_BATCH)) {
    const got = await readSplit(client, batch, "labels|aliases|claims");
    r.failures += got.failures;
    for (const id of batch)
      if (got.unread.has(id)) r.unread.add(id);
      else r.items.set(id, parseWikidataEntity(got.entities[id]));
  }
  const items = [...r.items.values()].filter((i): i is WikidataItem => !!i);
  for (let step = 0; step < CLASS_DEPTH; step++) {
    const todo = [
      ...new Set(
        items
          .filter((i) => !classed.has(i.id))
          .flatMap((i) => unknownClasses(i.classes, r.parents)),
      ),
    ].filter((c) => !r.parents.has(c));
    if (!todo.length) break;
    for (const batch of chunks(todo, CLASS_BATCH)) {
      const got = await readSplit(client, batch, "claims");
      r.failures += got.failures;
      if (got.unread.size) r.partial = true;
      // A class that could not be read stays unknown: the item is then not taken for a drone class.
      for (const id of batch)
        r.parents.set(id, got.unread.has(id) ? [] : superclassesOf(got.entities[id]));
    }
  }
  const makerIds = [...new Set(items.flatMap((i) => i.manufacturers))];
  for (const batch of chunks(makerIds, ENTITY_BATCH)) {
    const got = await readSplit(client, batch, "labels");
    r.failures += got.failures;
    if (got.unread.size) r.partial = true;
    for (const id of batch) {
      const it = got.unread.has(id) ? undefined : parseWikidataEntity(got.entities[id]);
      if (it) r.makers.set(id, it.label);
    }
  }
  return r;
}

/** Item id -> the one entry it is, with the entries that more than one item claims left out. */
function matchAll(
  reads: Reads,
  catalogue: ReadonlyMap<string, Drone>,
  index: ReturnType<typeof nameIndex>,
  classed: ReadonlySet<string>,
): Map<string, MatchResult> {
  const out = new Map<string, MatchResult>();
  const itemsPerEntry = new Map<string, string[]>();
  for (const [id, item] of reads.items) {
    if (!item) continue;
    // A maker that could not be read is not known to agree: the item waits for a night it can be.
    const labels = item.manufacturers.flatMap((m) => {
      const l = reads.makers.get(m);
      return l ? [l] : [];
    });
    const m =
      labels.length < item.manufacturers.length
        ? ({ matched: false, why: "its manufacturer could not be read" } as const)
        : matchItem(
            item,
            catalogue,
            index,
            labels,
            classed.has(id) || isDroneClass(item.classes, reads.parents),
          );
    out.set(id, m);
    if (m.matched) itemsPerEntry.set(m.drone.id, [...(itemsPerEntry.get(m.drone.id) ?? []), id]);
  }
  for (const [entry, ids] of itemsPerEntry)
    if (ids.length > 1)
      for (const id of ids)
        out.set(id, {
          matched: false,
          why: `${ids.length} Wikidata items share the names of entry ${entry}`,
        });
  return out;
}

async function postTexts(ids: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const batch of chunks([...new Set(ids)], TEXT_BATCH)) {
    const rows = await serverServices().verification.postTexts(batch);
    for (const r of rows) if (r.text) out.set(r.id, r.text);
  }
  return out;
}

async function withdraw(
  fx: ExternalFixture,
  id: string,
  status: "superseded" | "rejected",
  why: string,
  actor: { actor: string; actorKind: "system" | "analyst" },
): Promise<boolean> {
  const done = await serverServices().evaluation.withdrawExternalAnswer(id, status, actor.actor);
  if (!done) return false;
  await recordAutonomyEvent({
    action: "external_answer_withdrawn",
    ...actor,
    targetCollection: EXTERNAL_TARGET,
    targetId: id,
    category: "known_answers",
    verdict: status,
    before: { status: "approved", external: fx.external },
    after: { status },
    reason: why,
    reversible: false,
  });
  return true;
}

/**
 * One nightly run. Switch off, or no database: nothing is read or written. A Wikidata call that
 * fails leaves what it would have read untouched: an answer is withdrawn only on what Wikidata
 * said, never on silence.
 */
export async function runExternalAnswers(
  opts: { now?: Date; client?: WikidataClient } = {},
): Promise<ExternalRunReport> {
  if (!autonomySwitchEnabled(EXTERNAL_ANSWERS_SWITCH)) return skipped("EXTERNAL_ANSWERS=off");
  const services = serverServices();
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const { client, limited } = stopAtLimit(opts.client ?? wikidataClient);

  const repo = new LocalDroneRepository();
  await repo.attach(await services.backend.documents());
  const catalog = catalogueOf(repo);
  const byId = new Map(catalog.map((d) => [d.id, d]));
  const index = nameIndex(catalog);

  const answers = stored(await services.evaluation.externalAnswers());
  const active = answers.filter((a) => a.row.status === "approved");
  const blocked = new Set(
    answers
      .filter((a) => a.row.status === "rejected")
      .map((a) => pairKey(a.fx.external.item, a.fx.external.postId)),
  );

  // 1. Search the names of the whole catalogue, then read what was found and what is in force. An
  // item can only match through a name of its entry, so with the entry's own names searched, however
  // they are spaced, a second item of that name is found too and shows up as a twin.
  const searched = new Set<string>();
  const found = new Set<string>();
  let failures = 0;
  for (const { entries, names } of searchBatches(catalog, index)) {
    if (limited()) break;
    try {
      for (const hit of await client.search([...names])) found.add(hit.id);
      for (const d of entries) searched.add(d.id);
    } catch (e) {
      failures++;
      if (!limited()) console.error("[evaluation:external] a search failed", e);
    }
  }
  const reads = await readItems(
    client,
    [...found, ...active.map((a) => a.fx.external.item)],
    found,
  );
  const matches = matchAll(reads, byId, index, found);
  failures += reads.failures;
  const report: ExternalRunReport = {
    ...skipped("ok"),
    ran: true,
    searched: searched.size,
    items: [...reads.items.values()].filter(Boolean).length,
    matched: [...matches.values()].filter((m) => m.matched).length,
  };

  // 2. Withdrawals: Wikidata stopped stating it, the item stopped matching, or an analyst rejected
  // the claim that pointed at the post.
  const standing = new Set<string>();
  for (const { row, fx } of active) {
    const item = fx.external.item;
    if (reads.unread.has(item)) {
      standing.add(pairKey(item, fx.external.postId));
      continue;
    }
    const m = matches.get(item);
    // Not matching says nothing when a class could not be read, or when the search for the entry's
    // names, which knows an item's class at any depth, did not run.
    const entry = fx.external.droneId;
    const unsure = reads.partial || (byId.has(entry) && !searched.has(entry));
    if (reads.items.get(item) && !m?.matched && unsure) {
      standing.add(pairKey(item, fx.external.postId));
      continue;
    }
    const why = !reads.items.get(item)
      ? `${item} is missing or redirected on Wikidata`
      : !m?.matched
        ? `${item} no longer matches the entry: ${m?.why ?? "not read"}`
        : m.drone.id !== fx.external.droneId
          ? `${item} now matches entry ${m.drone.id}, not ${fx.external.droneId}`
          : analystRejected(byId.get(fx.external.droneId), fx)
            ? "an analyst rejected the claim from this post"
            : (() => {
                const s = stillStated(fx, reads.items.get(item));
                return s.holds ? undefined : s.why;
              })();
    if (!why) {
      standing.add(pairKey(item, fx.external.postId));
      continue;
    }
    if (
      await withdraw(fx, row.id, "superseded", why, { actor: EXTERNAL_ACTOR, actorKind: "system" })
    )
      report.withdrawn.push(row.id);
  }

  // 3. Additions, up to the cap.
  const cap = await readLoopCap(EXTERNAL_ACTOR, ["external_answer_added"], EXTERNAL_CAP_MAX, now);
  report.cap = cap.cap;
  // In force or rejected: not stored again. A superseded answer may come back as a new version.
  const storedIds = new Set(
    answers.filter((a) => a.row.status !== "superseded").map((a) => a.row.id),
  );
  const matched = [...matches]
    .flatMap(([id, m]) => {
      const item = reads.items.get(id);
      // An entry whose own search did not run (Wikidata limited the run) waits for a night it does.
      return m.matched && item && searched.has(m.drone.id)
        ? [{ item, drone: m.drone, keys: m.keys }]
        : [];
    })
    .sort((a, b) => a.item.id.localeCompare(b.item.id));
  const wanted = matched.flatMap(({ item, drone }) => pointers(drone, item).map((p) => p.postId));
  const texts = await postTexts(wanted);
  for (const { item, drone, keys } of matched) {
    if (report.added.length >= cap.cap) break;
    const inForce = [...standing].filter((k) => k.startsWith(`${item.id}|`)).length;
    if (inForce >= POSTS_PER_ITEM) continue;
    const skip = new Set(
      [...texts.keys()].filter(
        (post) => blocked.has(pairKey(item.id, post)) || standing.has(pairKey(item.id, post)),
      ),
    );
    const plans = planFixtures(item, drone, keys, texts, {
      skip,
      limit: POSTS_PER_ITEM - inForce,
    });
    for (const fx of plans) {
      if (report.added.length >= cap.cap) break;
      if (storedIds.has(fx.id)) continue;
      const inserted = await services.evaluation.insertExternalAnswer({
        id: fx.id,
        fixture: fx,
        decidedBy: EXTERNAL_ACTOR,
      });
      if (!inserted) continue;
      standing.add(pairKey(item.id, fx.external.postId));
      report.added.push(fx.id);
      await recordAutonomyEvent({
        action: "external_answer_added",
        actor: EXTERNAL_ACTOR,
        actorKind: "system",
        targetCollection: EXTERNAL_TARGET,
        targetId: fx.id,
        category: "known_answers",
        verdict: "approved",
        before: null,
        after: { status: "approved", external: fx.external, expectNames: fx.expectNames },
        reason:
          `Wikidata ${item.id} (${item.label}) states ${fx.external.entries.map(describeEntry).join("; ")}; ` +
          `post ${fx.external.postId} quotes it and names ${fx.expectNames?.[0] ?? drone.name}, entry ${drone.name}. ` +
          `The probes now grade the chain on this post.`,
        reversible: true,
      });
    }
  }
  report.failures = failures;
  if (limited() || failures) report.cutShort = true;
  report.reason =
    (limited() ? "Wikidata limited the requests and the run stopped early. " : "") +
    `${report.searched} of ${catalog.length} entries searched, ${report.items} items read, ${report.matched} matched; ` +
    `${report.added.length} answer(s) added (cap ${report.cap}), ${report.withdrawn.length} withdrawn` +
    (failures ? `; ${failures} Wikidata call(s) failed` : "");
  return report;
}

// ---------------------------------------------------------------------------------------------
// The owner's undo, the probes' read and the page's status
// ---------------------------------------------------------------------------------------------

export const OWNER_ACTOR = "analyst";

/** The owner takes an answer back: it leaves the probes, and its item and post are not paired again. */
export async function undoExternalAnswer(
  id: string,
): Promise<{ withdrawn: boolean; reason: string }> {
  const row = (await serverServices().evaluation.externalAnswers()).find((r) => r.id === id);
  if (!row || !isExternalFixture(row.fixture))
    return { withdrawn: false, reason: "no such answer" };
  if (row.status !== "approved") return { withdrawn: false, reason: `it is already ${row.status}` };
  const fx = row.fixture;
  const ok = await withdraw(
    fx,
    id,
    "rejected",
    `The owner took the known answer back; ${fx.external.item} and post ${fx.external.postId} are not paired again.`,
    { actor: OWNER_ACTOR, actorKind: "analyst" },
  );
  return ok
    ? { withdrawn: true, reason: "taken back" }
    : { withdrawn: false, reason: "it changed since it was read" };
}

/** The answers in force, as probe fixtures. Empty with the switch off or no database. */
export async function externalProbeFixtures(): Promise<ExternalFixture[]> {
  if (!autonomySwitchEnabled(EXTERNAL_ANSWERS_SWITCH)) return [];
  const services = serverServices();
  if (!services.backend.capabilities.sql) return [];
  return stored(await services.evaluation.externalAnswers())
    .filter((a) => a.row.status === "approved")
    .map((a) => a.fx);
}

function view(row: ExternalAnswerRow, fx: ExternalFixture): ExternalAnswerView {
  return {
    id: row.id,
    item: fx.external.item,
    itemLabel: fx.external.itemLabel,
    itemUrl: `${WIKIDATA_ITEM_URL}${fx.external.item}`,
    droneId: fx.external.droneId,
    droneName: fx.external.droneName,
    postId: fx.external.postId,
    source: fx.source,
    name: fx.expectNames?.[0] ?? fx.external.droneName,
    figures: fx.external.entries.map((e) => ({
      semantic: e.semantic,
      value: e.value,
      unit: e.unit,
      property: e.property,
      propertyLabel: propertyLabel(e.property),
      amount: e.amount,
      statedUnit: e.statedUnit,
      referenced: e.referenced,
    })),
    addedAt: (row.decidedAt ?? row.observedAt).toISOString(),
  };
}

/** The Autonomy page's view of the external answers. Read-only. */
export async function externalAnswersStatus(): Promise<ExternalAnswersStatus> {
  const services = serverServices();
  const sql = services.backend.capabilities.sql;
  const rows = sql ? stored(await services.evaluation.externalAnswers()) : [];
  const active = rows.filter((r) => r.row.status === "approved");
  const entries = active.flatMap((a) => a.fx.external.entries);
  const probes: ExternalProbeTally = sql
    ? await externalProbeTally(new Set(active.map((a) => a.row.id)))
    : { checks: 0, ok: 0, missed: 0, wrong: 0, posts: 0 };
  return {
    enabled: autonomySwitchEnabled(EXTERNAL_ANSWERS_SWITCH),
    source: "Wikidata",
    active: active.length,
    figures: entries.length,
    referenced: entries.filter((e) => e.referenced).length,
    systems: new Set(active.map((a) => a.fx.external.droneId)).size,
    superseded: rows.filter((r) => r.row.status === "superseded").length,
    rejected: rows.filter((r) => r.row.status === "rejected").length,
    byProperty: WIKIDATA_PROPERTIES.map((p) => ({
      property: p.id,
      label: p.label,
      figures: entries.filter((e) => e.property === p.id).length,
    })).filter((p) => p.figures > 0),
    answers: active.slice(0, 200).map((a) => view(a.row, a.fx)),
    probes,
  };
}
