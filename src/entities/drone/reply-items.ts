/**
 * What a model's reply listed and what of it could be kept. The schema drops a list item it cannot
 * read and says nothing, which is how every part the model named was lost for months (its field was
 * called `name`, not `part`): counted per list, a fault like it shows on the Operations page.
 */
export const REPLY_LISTS = [
  "specs",
  "components",
  "payloads",
  "sensors",
  "events",
  "systems",
  "systemExtractions",
] as const;
export type ReplyList = (typeof REPLY_LISTS)[number];

/** Per list: how many items the reply held and how many of them were dropped as unreadable. */
export type ReplyItems = Partial<Record<ReplyList, { listed: number; dropped: number }>>;

/** The counts of several replies together; undefined when none was counted. */
export function addReplyItems(all: readonly (ReplyItems | undefined)[]): ReplyItems | undefined {
  const counted = all.filter((x): x is ReplyItems => !!x);
  if (!counted.length) return undefined;
  const out: ReplyItems = {};
  for (const items of counted)
    for (const list of REPLY_LISTS) {
      const n = items[list];
      if (!n) continue;
      const sum = (out[list] ??= { listed: 0, dropped: 0 });
      sum.listed += n.listed;
      sum.dropped += n.dropped;
    }
  return out;
}

export const droppedReplyItems = (items: ReplyItems | undefined): number =>
  REPLY_LISTS.reduce((n, list) => n + (items?.[list]?.dropped ?? 0), 0);
