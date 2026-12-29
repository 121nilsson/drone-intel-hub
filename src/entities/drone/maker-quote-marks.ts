import { addCitation, MAX_CITATIONS } from "./link-citations";
import type { Drone, LinkCitation, OrganizationLink } from "./types";

/**
 * The quote a rule found in the stored posts for "this organisation makes this system", on the link it
 * stands behind: put there, taken back, and which links are still to be read for. The link
 * itself, and what a reading said of it, is never touched. Pure; the rule is
 * entities/link-graph/maker-quotes.ts and the loop shared/infra/identity/maker-quotes.server.ts.
 */

export const MAKER_QUOTE_CATEGORY = "maker_quote";

/** Roles a link can have for its organisation to be the one that makes the system. */
const MAKES: ReadonlySet<string> = new Set(["manufacturer", "developer"]);

export const isMakerLink = (l: OrganizationLink): boolean => MAKES.has(l.role);

/** A link among those of its entry, as a ledger row names it after the entry's id. */
export const makerLinkKey = (l: Pick<OrganizationLink, "organizationId" | "role">): string =>
  `${l.role}:${l.organizationId}`;

export const foundQuote = (l: OrganizationLink): LinkCitation | undefined =>
  l.citations?.find((c) => c.auto && c.quote);

export const hasQuote = (l: OrganizationLink): boolean => !!l.citations?.some((c) => c.quote);

export const makerLink = (d: Drone, key: string): OrganizationLink | undefined =>
  d.organizationLinks?.find((l) => isMakerLink(l) && makerLinkKey(l) === key);

export const isRefused = (d: Drone, key: string): boolean => !!d.makerQuotesRefused?.includes(key);

const withLink = (
  d: Drone,
  key: string,
  change: (l: OrganizationLink) => OrganizationLink,
): Drone => ({
  ...d,
  organizationLinks: (d.organizationLinks ?? []).map((l) =>
    isMakerLink(l) && makerLinkKey(l) === key ? change(l) : l,
  ),
});

/** The entry with the time the posts were last read for its link. */
export const withMakerLinkRead = (d: Drone, key: string, at: string): Drone =>
  withLink(d, key, (l) => ({ ...l, quotesAuto: { ...l.quotesAuto, checkedAt: at } }));

/** The entry with a quote found for one link; undefined when the link has no room or is gone. */
export function withFoundQuote(
  d: Drone,
  key: string,
  found: Omit<LinkCitation, "auto" | "at">,
  at: string,
): Drone | undefined {
  const link = makerLink(d, key);
  if (!link || isRefused(d, key) || hasQuote(link)) return undefined;
  const held = link.citations ?? [];
  const old = held.find((c) => c.sourceId === found.sourceId);
  // Another post's reason never makes way: taking the quote back could not restore it.
  if (!old && held.length >= MAX_CITATIONS) return undefined;
  // The reason a reading gave for the same post stays beside the quote.
  const reading = old?.reasoning ? { reasoning: old.reasoning, at: old.at } : { at };
  const citations = addCitation(held, { ...found, ...reading, auto: true });
  return withLink(d, key, (l) => ({ ...l, citations, quotesAuto: { checkedAt: at } }));
}

/**
 * The entry without the quote found for one link; undefined when it has none. With `again` the
 * posts are read for the link at the next run, for one whose post has gone or changed.
 */
export function withoutFoundQuote(
  d: Drone,
  key: string,
  reason: string,
  at: string,
  again = false,
): Drone | undefined {
  const link = makerLink(d, key);
  if (!link || !foundQuote(link)) return undefined;
  return withLink(d, key, ({ citations = [], ...l }) => {
    const left = citations.flatMap(({ auto, quote, ...c }) =>
      auto ? (c.reasoning ? [c] : []) : [quote ? { ...c, quote } : c],
    );
    return {
      ...l,
      ...(left.length ? { citations: left } : {}),
      quotesAuto: { ...(again ? {} : { checkedAt: at }), revokedAt: at, revokedReason: reason },
    };
  });
}

/** The entry whose owner wants no quote found for this link, now or if the link comes back. */
export function withMakerQuoteRefused(d: Drone, key: string, reason: string, at: string): Drone {
  const bare = withoutFoundQuote(d, key, reason, at) ?? d;
  if (isRefused(d, key)) return bare;
  return { ...bare, makerQuotesRefused: [...(d.makerQuotesRefused ?? []), key] };
}
