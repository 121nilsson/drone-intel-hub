import type { Drone, SpecClaim } from "@/entities/drone/types";
import type { MonitoredSource } from "@/entities/source/types";
import type { VerificationRepo } from "@/shared/contracts/verification-repo";
import { extractArticle } from "@/shared/infra/article.server";
import {
  recordAutonomyEvent,
  type AutonomyEventInput,
} from "@/shared/infra/autonomy/ledger.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { sameArticle } from "@/shared/infra/ingest/archive-look.server";
import { serverServices } from "@/shared/infra/server-services.server";
import { dateHolds, type PageDate } from "@/shared/infra/sources/page-date";
import { mapWithConcurrency } from "@/shared/infra/sources/pool";
import { safeGet } from "@/shared/infra/sources/safe-fetch.server";
import {
  LocalDispatchRepository,
  LocalDroneRepository,
} from "@/shared/infra/storage/local-repository";

/**
 * Gives the web pages stored without a publication date the one their markup states.
 *
 * Until 2026-12-30 no web page was asked for its date (page-date.ts reads it now, when the page is
 * collected). A figure's latest report speaks for its source (`latestReport`, entities/drone/consensus.ts),
 * and without a date it was the page read last: an article of 2022 that a search found in December 2026
 * outranked everything the outlet had written since. The stored text has no markup, so the page is
 * fetched once more. Only pages of sources we follow, with a claim on them, are asked.
 *
 *  - Switch: `page_dates`, read here at call time. Off: no stored page is fetched or dated.
 *  - Gate: the rules of page-date.ts, a day not later than the one the page was first stored, and the
 *    page still carrying the article that was stored (`sameArticle`).
 *  - Record: `RawDispatch.pageDate` on each page, and one `pages_dated` event per run that dated one,
 *    written after the store has the dates. A claim that a page's date did not reach (the write failed,
 *    the run died, a queued candidate was filed later) gets it from the page in a later run.
 *  - Way back: the event's row on the Ledger page takes the run's dates off the pages and their claims
 *    (`undoPageDates`), and those pages are not asked again.
 *  - Brake: PAGES_PER_RUN and RUN_MS, once per page.
 */
export const PAGES_PER_RUN = 10;
const PAGE_LANES = 4;
/** No page is asked for after this long: ten slow ones of one host would hold the sync. */
const RUN_MS = 30_000;
/** A page that could not be fetched this many times is given up. */
export const MAX_TRIES = 3;

/** What a page says now: undefined when it was not reached, null when it holds no article. */
type PageNow = { text: string; published?: PageDate } | null | undefined;

const pageNow = async (url: string): Promise<PageNow> => {
  // Addresses were stored with their ampersands escaped.
  const page = await safeGet(url.replace(/&(?:#0?38|amp);/gi, "&"));
  if (page.ok) return extractArticle(page.html, page.url);
  // A name that does not resolve reads as a private host, and that passes too.
  return page.reason === "fetch_failed" || page.reason === "private_host" ? undefined : null;
};

export interface PageDatesDeps {
  dispatches: Pick<LocalDispatchRepository, "list" | "update" | "preload" | "flush">;
  drones: Pick<LocalDroneRepository, "list" | "upsert" | "flush">;
  sources: readonly Pick<MonitoredSource, "id">[];
  verification: Pick<VerificationRepo, "pageDates">;
  page?: (url: string) => Promise<PageNow>;
  record?: (event: AutonomyEventInput) => Promise<unknown>;
  now?: string;
}

/** The entry with `change` made to its claims; the same object when it changed none. */
function withEachClaim(drone: Drone, change: (c: SpecClaim) => SpecClaim): Drone {
  let touched = false;
  const specs = drone.specs.map((s) => {
    const claims = s.claims.map(change);
    if (claims.every((c, i) => c === s.claims[i])) return s;
    touched = true;
    return { ...s, claims };
  });
  return touched ? { ...drone, specs } : drone;
}

/** Changes the claims of every entry that has one to change; says how many entries that was. */
function changeClaims(
  drones: Pick<LocalDroneRepository, "list" | "upsert">,
  change: (c: SpecClaim) => SpecClaim,
): number {
  let changed = 0;
  for (const drone of drones.list()) {
    const next = withEachClaim(drone, change);
    if (next === drone) continue;
    drones.upsert(next, (fresh) => withEachClaim(fresh, change));
    changed++;
  }
  return changed;
}

/** The web pages of followed sources that some undated claim was read from. */
function pagesBehindClaims(
  drones: readonly Drone[],
  sources: readonly Pick<MonitoredSource, "id">[],
): string[] {
  const followed = new Set(sources.map((s) => s.id));
  const ids = new Set<string>();
  for (const d of drones)
    for (const s of d.specs)
      for (const c of s.claims) {
        const at = c.publishedAt ? -1 : (c.sourceId?.indexOf("|web:") ?? -1);
        if (at > 0 && followed.has(c.sourceId!.slice(0, at))) ids.add(c.sourceId!);
      }
  return [...ids];
}

/** Asks the next pages for their date and returns how many got one. */
export async function dateStoredPages(deps: PageDatesDeps): Promise<number> {
  if (!autonomySwitchEnabled("page_dates")) return 0;
  const { dispatches, drones, verification } = deps;
  const behind = pagesBehindClaims(drones.list(), deps.sources);
  if (!behind.length) return 0;
  const known = await verification.pageDates(behind);
  const ids = known.filter((p) => !p.publishedAt && !p.asked).slice(0, PAGES_PER_RUN);

  const at = deps.now ?? new Date().toISOString();
  const read = await askPages(deps, new Set(ids.map((p) => p.id)), at);
  await dispatches.flush();
  // What the store has, not what was asked of it: a date that was not written is read again.
  const landed = read.size ? await verification.pageDates([...read.keys()]) : [];
  const dates = new Map(
    [...known, ...landed].flatMap((p) => (p.publishedAt ? [[p.id, p.publishedAt] as const] : [])),
  );
  if (!dates.size) return 0;

  // The pages whose date an entry's claims still lack, read before the write and after it.
  const lacking = () =>
    new Map(
      drones.list().flatMap((d) => {
        const pages = d.specs.flatMap((s) =>
          s.claims.flatMap((c) =>
            !c.publishedAt && dates.has(c.sourceId ?? "") ? [c.sourceId!] : [],
          ),
        );
        return pages.length ? [[d.id, new Set(pages)] as const] : [];
      }),
    );
  const before = lacking();
  changeClaims(drones, (c) => {
    const date = c.publishedAt ? undefined : dates.get(c.sourceId ?? "");
    return date ? { ...c, publishedAt: date } : c;
  });
  await drones.flush();
  const after = lacking();
  const written = [...before].filter(([id]) => !after.has(id));
  const fresh = landed.filter((p) => p.publishedAt).map((p) => p.id);
  const late = [...new Set(written.flatMap(([, pages]) => [...pages]))].filter(
    (id) => !fresh.includes(id),
  );
  if (!fresh.length && !late.length) return 0;
  await (deps.record ?? recordAutonomyEvent)({
    action: "pages_dated",
    actor: "sources:sync",
    actorKind: "system",
    targetCollection: "dispatches",
    targetId: `pages:${at}`,
    category: "sources:dates",
    before: { posts: fresh.map((id) => ({ id, date: null })) },
    after: {
      posts: fresh.map((id) => ({ id, date: dates.get(id)!, field: read.get(id)!.field })),
      // Their date is taken back with the run that dated the page, which clears every claim it reached.
      ...(late.length ? { late: late.map((id) => ({ id, date: dates.get(id)! })) } : {}),
      entries: written.length,
      ...(after.size ? { failed: after.size } : {}),
    },
    reason: [
      ...(fresh.length
        ? [`${fresh.length} stored web page(s) have the publication date their markup states`]
        : []),
      ...(late.length
        ? [`${late.length} page(s) that had a date gave it to figures that lacked it`]
        : []),
      `the figures of ${written.length} system(s) are dated by them`,
      ...(after.size ? [`those of ${after.size} could not be written and are tried again`] : []),
    ].join("; "),
    reversible: fresh.length > 0,
  });
  return fresh.length;
}

/** Fetches these pages and writes what each states on its post; returns the dates taken. */
async function askPages(
  { dispatches, page: ask = pageNow }: PageDatesDeps,
  wanted: ReadonlySet<string>,
  at: string,
): Promise<Map<string, PageDate>> {
  const dated = new Map<string, PageDate>();
  if (!wanted.size) return dated;
  await dispatches.preload([...wanted]);
  const posts = dispatches.list().filter((d) => wanted.has(d.id) && !d.publishedAt && !d.pageDate);
  const stopAt = Date.now() + RUN_MS;
  await mapWithConcurrency(
    posts,
    PAGE_LANES,
    async (d) => {
      if (Date.now() > stopAt) return;
      const page = await ask(d.url).catch(() => undefined);
      if (page === undefined && (d.pageDateTries ?? 0) + 1 < MAX_TRIES) {
        dispatches.update(d.id, { pageDateTries: (d.pageDateTries ?? 0) + 1 });
        return;
      }
      const date = page?.published;
      if (!page || !date || !dateHolds(date, d.createdAt) || !sameArticle(d.text, page.text)) {
        dispatches.update(d.id, { pageDate: { at, found: "none" } });
        return;
      }
      dated.set(d.id, date);
      dispatches.update(d.id, {
        publishedAt: date.value,
        pageDate: { at, found: "date", field: date.field, original: date.original },
      });
    },
    { key: (d) => (URL.canParse(d.url) ? new URL(d.url).host : d.url) },
  );
  return dated;
}

/**
 * The owner's way back from one run, from its Ledger row: its dates come off the claims and then off
 * the pages, also off claims that got it from the page since. Another date is left, and so is one that
 * an event took from the page when it was read again meanwhile. When something could not be written
 * nothing is recorded, and asking again does the rest.
 */
export async function undoPageDates(
  targetId: string,
): Promise<{ withdrawn: boolean; reason: string }> {
  const { ledger, backend } = serverServices();
  const page = await ledger.page({ actions: ["pages_dated"], target: targetId, limit: 1 });
  const event = page.events[0];
  if (event?.reversedBy) return { withdrawn: false, reason: "this run is already taken back" };
  const after = event?.after as { posts?: { id: string; date: string }[] } | null | undefined;
  const given = new Map((after?.posts ?? []).map((p) => [p.id, p.date]));
  if (!given.size) return { withdrawn: false, reason: "this run dated no page" };

  const store = await backend.documents();
  const drones = new LocalDroneRepository();
  const dispatches = new LocalDispatchRepository();
  const failures: string[] = [];
  const at = new Date().toISOString();
  const listed = () => dispatches.list().filter((d) => given.has(d.id));
  let cleared: string[] = [];
  let changed: number;
  const off = [drones, dispatches].map((r) => r.onStorageError((m) => failures.push(m)));
  try {
    await Promise.all([drones.attach(store), dispatches.attach(store)]);
    changed = changeClaims(drones, (c) => {
      if (!c.publishedAt || given.get(c.sourceId ?? "") !== c.publishedAt) return c;
      const { publishedAt: _taken, ...rest } = c;
      return rest;
    });
    await drones.flush();
    if (!failures.length) {
      await dispatches.preload([...given.keys()]);
      // A page the store has no date for is marked too, or the next run would date it again.
      const due = listed().filter(
        (d) =>
          (!d.publishedAt || d.publishedAt === given.get(d.id)) && d.pageDate?.found !== "undone",
      );
      changed += due.length;
      for (const d of due)
        dispatches.update(d.id, {
          publishedAt: undefined,
          pageDate: { at, ...d.pageDate, found: "undone" },
        });
      await dispatches.flush();
      cleared = listed()
        .filter((d) => !d.publishedAt)
        .map((d) => d.id);
    }
  } finally {
    for (const stop of off) stop();
  }
  if (failures.length)
    return { withdrawn: false, reason: `not all of it could be written: ${failures[0]}` };
  if (!changed) return { withdrawn: false, reason: "none of its dates is in use" };
  await recordAutonomyEvent({
    action: "page_dates_withdrawn",
    actor: "analyst",
    actorKind: "analyst",
    targetCollection: "dispatches",
    targetId,
    category: "sources:dates",
    before: { posts: cleared.map((id) => ({ id, date: given.get(id) })) },
    after: { posts: cleared.map((id) => ({ id, date: null })) },
    reason: `${cleared.length} web page(s) and their figures are without a publication date again, and the pages are not asked another time`,
    reversible: false,
  });
  return { withdrawn: true, reason: `${cleared.length} page(s) are without a date again` };
}
