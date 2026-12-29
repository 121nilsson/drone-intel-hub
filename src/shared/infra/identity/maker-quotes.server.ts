import { isSuspectPost } from "@/entities/dispatch/injection-scan";
import type { RawDispatch } from "@/entities/dispatch/types";
import { catalogNames } from "@/entities/drone/catalog-names";
import { catalogueView } from "@/entities/drone/identity-group";
import {
  foundQuote,
  hasQuote,
  isMakerLink,
  isRefused,
  MAKER_QUOTE_CATEGORY,
  makerLink,
  makerLinkKey,
  withFoundQuote,
  withMakerLinkRead,
  withMakerQuoteRefused,
  withoutFoundQuote,
} from "@/entities/drone/maker-quote-marks";
import type { Drone, LinkCitation, OrganizationLink } from "@/entities/drone/types";
import { makerReader, type MakerReader } from "@/entities/link-graph/maker-quotes";
import { organisationReader } from "@/entities/link-graph/organisations";
import { quoteIn, systemNamer } from "@/entities/link-graph/quote";
import { DocumentConflictError } from "@/shared/contracts/store";
import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { readLoopCap } from "@/shared/infra/autonomy/loop-cap.server";
import { autonomySwitchEnabled } from "@/shared/infra/autonomy/switches.server";
import { serverServices } from "@/shared/infra/server-services.server";

/**
 * Quotes for the links that say who makes a system. Until 2026-12-29 a link kept the model's reason
 * and no post, so 1,905 of them had nothing a reader could check. For most a stored post says it, and
 * a rule can find the sentence (entities/link-graph/maker-quotes.ts) without reading the archive
 * with a model again.
 *
 * Why it may run without an analyst: the rule is deterministic and takes the post's own words; it
 * adds one quote to a link the catalogue already has and changes neither the link nor any figure; the
 * quote carries a mark; each link given quotes is a ledger event with an undo on the Ledger page;
 * the cap comes from the loop's own ledger and starts at 1; and a quote goes when the rule, the
 * names or the post no longer bear it out. Reading a post again leaves the quote alone: it is this
 * loop's, and only it, the breaker or the owner takes it back, each with a ledger row.
 */

export const MAKER_QUOTES_ACTOR = "identity:maker-quotes";
/** The most links given quotes in one run; the cap starts at 1. */
export const MAX_MAKER_QUOTES_PER_RUN = 25;
export const MAX_LINKS_READ_PER_RUN = 40;
/** After a rule change many may go at once; the rest wait for the next run. */
export const MAX_QUOTES_WITHDRAWN_PER_RUN = 50;
/** A link no post spoke for is read for again after this, and one the breaker took from. */
export const REST_MS = 30 * 24 * 3_600_000;
/** Posts looked up at once. */
const POSTS_AT_ONCE = 200;
export const POSTS_PER_NAME = 300;

export interface MakerQuotesReport {
  ran: boolean;
  reason: string;
  /** Links the archive was read for. */
  read: number;
  added: string[];
  withdrawn: string[];
  /** Links without a quote that have not been read for yet, after this run. */
  waiting: number;
}

const skipped = (reason: string): MakerQuotesReport => ({
  ran: false,
  reason,
  read: 0,
  added: [],
  withdrawn: [],
  waiting: 0,
});

type EventInput = Parameters<typeof recordAutonomyEvent>[0];

const said = (q: LinkCitation | undefined) =>
  q ? { postId: q.sourceId, source: q.source ?? null, quote: q.quote ?? null } : null;

/** The ledger event for a quote taken back: the loop, the breaker and the owner share it. */
export function makerQuoteWithdrawnEvent(args: {
  drone: Drone;
  /** As the ledger row that added the quote names it. */
  key: string;
  /** Absent when the link has gone since. */
  link: OrganizationLink | undefined;
  actor: string;
  actorKind?: EventInput["actorKind"];
  reason: string;
}): EventInput {
  const { drone, key, link } = args;
  const organisation = link?.name ?? null;
  return {
    action: "maker_quote_withdrawn",
    actor: args.actor,
    actorKind: args.actorKind ?? "system",
    targetCollection: "drones",
    targetId: `${drone.id}/${key}`,
    category: MAKER_QUOTE_CATEGORY,
    before: { organisation, quote: said(link && foundQuote(link)) },
    after: { organisation, quote: null },
    reason: args.reason,
    reversible: true,
  };
}

/** Lets a request be answered: a rule over some hundred links in one go would hold it up. */
const breathe = () => new Promise<void>((done) => setImmediate(done));

const past = (at: string | undefined, span: number, now: number) =>
  !at || Number.isNaN(Date.parse(at)) || now - Date.parse(at) >= span;

export async function runMakerQuotes(
  opts: { now?: Date; maxApply?: number; maxRead?: number } = {},
): Promise<MakerQuotesReport> {
  const services = serverServices();
  if (!autonomySwitchEnabled("maker_quotes")) return skipped("switched off");
  if (!services.backend.capabilities.sql) return skipped("no database configured");
  const now = opts.now ?? new Date();
  const at = now.toISOString();
  const maxRead = opts.maxRead ?? MAX_LINKS_READ_PER_RUN;

  const documents = await services.backend.documents();
  const rows = new Map<string, { doc: Drone; rev: number }>();
  for (const r of (await documents.load("drones")) ?? []) rows.set(r.doc.id, r);

  /** Write a stored document at the revision this run read; false when it moved on. */
  const save = async (doc: Drone): Promise<boolean> => {
    const row = rows.get(doc.id);
    if (!row) return false;
    try {
      rows.set(doc.id, { doc, rev: await documents.put("drones", doc, row.rev) });
      return true;
    } catch (e) {
      if (e instanceof DocumentConflictError) return false;
      throw e;
    }
  };

  // A system goes by the names of its whole merge group; the link stays on the entry that has it.
  const view = catalogueView([...rows.values()].map((r) => r.doc));
  // "" for nobody ("Unknown", several companies in one string): the Links page draws no such link.
  const maker = organisationReader(
    view.flatMap((d) => [
      d.manufacturer ?? "",
      ...(d.organizationLinks ?? []).map((l) => l.name),
      ...(d.components ?? []).map((c) => c.manufacturer),
    ]),
  );
  const links = view.flatMap((entry) => {
    const members = (entry.viewOf ?? [entry.id]).flatMap((id) => rows.get(id)?.doc ?? []);
    const seen = new Set<string>();
    return members.flatMap((doc) =>
      (doc.organizationLinks ?? []).filter(isMakerLink).flatMap((link) => {
        const key = makerLinkKey(link);
        const all = members.flatMap((m) => makerLink(m, key) ?? []);
        const refused = members.some((m) => isRefused(m, key));
        // Two entries of one group with the same link are one link to a reader.
        const wants = !seen.has(key) && !all.some(hasQuote) && !refused;
        seen.add(key);
        return [{ entry, id: doc.id, key, link, wants, refused }];
      }),
    );
  });

  const report: MakerQuotesReport = { ...skipped("ok"), ran: true };
  const namesSystem = systemNamer();

  // 1. Quotes in force, first, so a withdrawal is never starved by new ones: each against the rule
  // under the names of today, and against its post.
  const held = links.flatMap((l) => {
    const quote = foundQuote(l.link);
    return quote ? [{ ...l, quote }] : [];
  });
  const ids = [...new Set(held.map((l) => l.quote.sourceId))];
  const posts = new Map<string, RawDispatch>();
  for (let i = 0; i < ids.length; i += POSTS_AT_ONCE)
    for (const { doc } of await documents.loadByIds("dispatches", ids.slice(i, i + POSTS_AT_ONCE)))
      posts.set(doc.id, doc);
  const lapsed = (l: (typeof held)[number]): string | undefined => {
    if (l.refused) return "the owner wants none on this link";
    const quote = l.quote.quote ?? "";
    if (!maker(l.link.name) || !makerReader(l.entry, l.link.name, namesSystem)?.holds(quote))
      return "it does not say who makes the system";
    const post = posts.get(l.quote.sourceId);
    if (!post || post.status === "irrelevant") return "its post is no longer in the archive";
    if (isSuspectPost(post)) return "its post carries text aimed at an AI reader";
    return quoteIn(post.text, quote) === "whole" ? undefined : "its post no longer says it";
  };
  for (const [i, l] of held.entries()) {
    if (report.withdrawn.length >= MAX_QUOTES_WITHDRAWN_PER_RUN) break;
    if (i % 25 === 24) await breathe();
    const why = lapsed(l);
    if (!why) continue;
    const doc = rows.get(l.id)!.doc;
    const next = withoutFoundQuote(doc, l.key, why, at, true);
    if (!next || !(await save(next))) continue;
    report.withdrawn.push(`${l.id}/${l.key}`);
    await recordAutonomyEvent(
      makerQuoteWithdrawnEvent({
        drone: doc,
        key: l.key,
        link: l.link,
        actor: MAKER_QUOTES_ACTOR,
        reason: `${doc.name}: the quote for ${l.link.name} as its maker is taken back - ${why}`,
      }),
    );
  }

  // 2. Links without a quote: never read for first, then the ones read for longest ago.
  const open = links
    .filter(
      (l) =>
        l.wants &&
        !!maker(l.link.name) &&
        past(l.link.quotesAuto?.checkedAt, REST_MS, now.getTime()),
    )
    .sort((a, b) =>
      (a.link.quotesAuto?.checkedAt ?? "").localeCompare(b.link.quotesAuto?.checkedAt ?? ""),
    );
  report.waiting = open.length;
  if (!open.length) return report;
  const maxApply =
    opts.maxApply ??
    (await readLoopCap(MAKER_QUOTES_ACTOR, ["maker_quote_added"], MAX_MAKER_QUOTES_PER_RUN, now))
      .cap;
  // Nothing may be added: a link read now would only have its quote found and thrown away.
  if (maxApply < 1) return { ...report, reason: "paused: its quotes keep being taken back" };

  for (const l of open) {
    if (report.read >= maxRead || report.added.length >= maxApply) break;
    report.read++;
    report.waiting--;
    const reader = makerReader(l.entry, l.link.name, namesSystem);
    const found = reader && (await quoteFor(l.entry, reader));
    const doc = rows.get(l.id)!.doc;
    const next = found && withFoundQuote(doc, l.key, found, at);
    if (!next) {
      await save(withMakerLinkRead(doc, l.key, at));
      continue;
    }
    if (!(await save(next))) continue;
    report.added.push(`${l.id}/${l.key}`);
    await recordAutonomyEvent({
      action: "maker_quote_added",
      actor: MAKER_QUOTES_ACTOR,
      actorKind: "system",
      targetCollection: "drones",
      targetId: `${l.id}/${l.key}`,
      category: MAKER_QUOTE_CATEGORY,
      before: { organisation: l.link.name, quote: null },
      after: { organisation: l.link.name, quote: said(foundQuote(makerLink(next, l.key)!)) },
      reason: `${doc.name}: a stored post says that ${l.link.name} makes it - "${found.quote}"`,
      reversible: true,
    });
  }
  return report;

  /** The shortest sentence of any post: it says it most plainly. */
  async function quoteFor(entry: Drone, reader: MakerReader) {
    const read = new Set<string>();
    let best: { sourceId: string; source: string; quote: string } | undefined;
    for (const name of catalogNames(entry).slice(0, 3))
      for (const p of await services.verification.postsMentioning(name, POSTS_PER_NAME)) {
        if (read.has(p.id)) continue;
        read.add(p.id);
        if (p.injectionSuspect && !p.injectionCleared) continue;
        const quote = reader.sentence(p.text);
        // Asked as the check above asks it, so a quote is never put back and taken off in turns.
        if (!quote || quoteIn(p.text, quote) !== "whole") continue;
        if (!best || quote.length < best.quote.length)
          best = {
            sourceId: p.id,
            source: [p.sourceName, p.url].filter(Boolean).join(" · "),
            quote,
          };
      }
    return best;
  }
}

/**
 * The owner's undo, from the Ledger row: the quote goes and none is looked for again, also when the
 * quote or the link has gone in the meantime.
 */
export async function undoMakerQuotes(
  targetId: string,
): Promise<{ withdrawn: boolean; reason: string }> {
  const refuse = (reason: string) => ({ withdrawn: false, reason });
  const cut = targetId.indexOf("/");
  const [droneId, key] = [targetId.slice(0, cut), targetId.slice(cut + 1)];
  const documents = await serverServices().backend.documents();
  const [row] = await documents.loadByIds("drones", [droneId]);
  if (!row) return refuse("the entry is no longer in the catalogue");
  if (isRefused(row.doc, key)) return refuse("it is already taken back");
  const at = new Date().toISOString();
  const link = makerLink(row.doc, key);
  try {
    await documents.put(
      "drones",
      withMakerQuoteRefused(row.doc, key, "taken back by the owner", at),
      row.rev,
    );
  } catch (e) {
    if (e instanceof DocumentConflictError) return refuse("the entry was just changed; try again");
    throw e;
  }
  const recorded = await recordAutonomyEvent(
    makerQuoteWithdrawnEvent({
      drone: row.doc,
      key,
      link,
      actor: "analyst",
      actorKind: "analyst",
      reason: `${row.doc.name}: the owner took back the quote for ${link?.name ?? "an organisation"} as its maker; none is looked for again`,
    }),
  );
  return recorded
    ? { withdrawn: true, reason: "taken back" }
    : refuse("the quote is gone, but the ledger did not record it");
}
