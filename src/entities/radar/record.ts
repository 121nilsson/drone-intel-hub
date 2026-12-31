import { readTime } from "@/entities/dispatch/post-time";
import type { DispatchStatus, RawDispatch, TimestampSemantics } from "@/entities/dispatch/types";
import { outletKey } from "@/entities/source/outlet-record";
import type { SourceKind, SourcePlatform } from "@/entities/source/types";

/**
 * What the radar writes down about a post, once, so that weeks can be compared later. The archive
 * itself cannot be: a re-read rewrites a post's `droneIds`, a merge moves an entry, a gate change
 * drops other posts than before. So a row is never changed and never removed, and what was not
 * written when it was made cannot be recovered. Pure; the job is shared/infra/radar/scan.server.ts.
 */

/** The statuses that say a post has been judged: analysed, dropped, or stored as a copy. */
export const RECORDED_STATUSES = ["processed", "irrelevant", "duplicate"] as const;
export type RecordedStatus = (typeof RECORDED_STATUSES)[number];
/** The rest: such a post has no row yet and is counted as waiting. */
export const WAITING_STATUSES = ["pending", "failed"] as const satisfies readonly Exclude<
  DispatchStatus,
  RecordedStatus
>[];

const isRecorded = (s: DispatchStatus): s is RecordedStatus =>
  (RECORDED_STATUSES as readonly string[]).includes(s);

/**
 * What a post's date rests on. "unstamped": it has one, but its source did not say what kind, which
 * is so for every post before 2026-11-29. "collection": the adapter wrote its own clock. "none": no
 * date that can be one, or none when the post was read, as for every Web page before 2026-12-31.
 */
export type DateBasis = "published" | "declared" | "unstamped" | "collection" | "none";

/** No post is dated before the Web or after this century; a feed's typo ("20226") is. */
const [OLDEST, NEWEST] = [Date.UTC(1990, 0), Date.UTC(2100, 0)];

/** When a post says it was published; undefined for a date that cannot be one. */
function publicationTime(publishedAt: string | undefined): number | undefined {
  const t = readTime(publishedAt);
  return t !== undefined && t >= OLDEST && t < NEWEST ? t : undefined;
}

export function dateBasis(
  publishedAt: string | undefined,
  semantics: TimestampSemantics | undefined,
): DateBasis {
  if (publicationTime(publishedAt) === undefined) return "none";
  switch (semantics) {
    case "source_published":
      return "published";
    case "author_declared_created":
      return "declared";
    case "collection_time":
      return "collection";
    // A feed that gives only when an item was updated is stamped "unknown": no better than no stamp.
    default:
      return "unstamped";
  }
}

/** Which entries a post is tied to, as the archive has it now. */
export interface PostLinks {
  id: string;
  outcome?: RawDispatch["outcome"];
  droneIds: readonly string[];
  /** The entries its candidates were merged into or promoted to. */
  filedOn: readonly string[];
}

/** A stored post with only what the rules read, and its source as it is now. */
export interface ArchivedPost extends PostLinks {
  sourceId: string;
  sourceName: string;
  status: DispatchStatus;
  collectedAt: string;
  /** When it was last judged; a copy is never judged. */
  judgedAt?: string;
  publishedAt?: string;
  semantics?: TimestampSemantics;
  /**
   * Its date was asked for after it had been stored (ingest/page-dates.server.ts). Only pages that a
   * figure was read from are asked, so a level that took them would hold some of an outlet's pages of
   * those weeks and not the others.
   */
  datedLater?: boolean;
  duplicateOf?: string;
  gateVersion?: string;
  ownSearch: boolean;
  /** This and the next two are absent when no source stands for it (any more). */
  platform?: SourcePlatform;
  kind?: SourceKind;
  alignment?: string;
}

export interface RadarPost {
  postId: string;
  sourceId: string;
  /** `outletKey` of the source's name. */
  outlet: string;
  platform?: SourcePlatform;
  kind?: SourceKind;
  alignment?: string;
  status: RecordedStatus;
  duplicateOf?: string;
  collectedAt: string;
  /** Left out when the date is our own clock (`collection`): it says nothing about publication. */
  publishedAt?: string;
  dateBasis: DateBasis;
  gateVersion?: string;
  ownSearch: boolean;
  /**
   * When the post was judged. It tells a post that waited to be read from one the recorder was late
   * to: a long age means the first only when this is long after the collection too.
   */
  judgedAt?: string;
  recordedAt: string;
  /** From its collection to this row. */
  ageHours: number;
  /**
   * The row says how the archive had the post when the recording began and not how it was first read:
   * it was judged before then, or collected so long before that a later judging must be a re-read.
   */
  backfilled: boolean;
}

export interface RadarMention {
  postId: string;
  /** The entry's id as it was filed; read through `subjectsToday`. */
  subject: string;
  /**
   * The post was filed on the entry when the row was written. False for an entry a reading only
   * matched: a queued or discarded post keeps such a match in `droneIds`.
   */
  filed: boolean;
  /**
   * Added on a later night than the post's own row. An entry that was only matched then and filed
   * since has two rows: the match, and the filing as a late one.
   */
  late: boolean;
  writtenAt: string;
}

export interface RadarRecord {
  post: RadarPost;
  mentions: RadarMention[];
}

/**
 * A post is judged well within this from its collection. One collected longer before the recording
 * began and judged after it was waiting to be read again on the first night, or had failed. Its
 * judging time says nothing about when its own week knew it, so it must not be held against that week.
 */
const FIRST_READING_MS = 48 * 3_600_000;

/** The outcomes that say the pipeline itself filed the post on the entries in its `droneIds`. */
export const FILED_OUTCOMES = ["auto-merged", "auto-promoted"] as const;

/** Each entry the post is tied to, once, and whether it was filed there. */
function subjectsOf(post: PostLinks): Map<string, boolean> {
  const filed = new Set(post.filedOn);
  const direct = FILED_OUTCOMES.some((o) => o === post.outcome);
  return new Map(
    [...post.droneIds, ...post.filedOn].filter(Boolean).map((id) => [id, direct || filed.has(id)]),
  );
}

/**
 * The row and the mentions of a post that has none yet; undefined while it waits to be judged.
 * `began` is when the first row of all was written, which is `now` in the first run. A first run
 * that stopped halfway is finished by the next one with the same mark.
 */
export function recordOf(
  post: ArchivedPost,
  at: { now: string; began: string },
): RadarRecord | undefined {
  if (!isRecorded(post.status)) return undefined;
  // A date given later is not how the post was read; the post itself keeps it.
  const stated = post.datedLater ? undefined : post.publishedAt;
  const basis = dateBasis(stated, post.semantics);
  const published = basis === "collection" ? undefined : publicationTime(stated);
  const collected = Date.parse(post.collectedAt);
  const began = Date.parse(at.began);
  // A page our own search found on a host we do not follow has no source to take it from.
  const platform = post.platform ?? (post.ownSearch ? "Web" : undefined);
  return {
    post: {
      postId: post.id,
      sourceId: post.sourceId,
      outlet: outletKey(post.sourceName || post.sourceId),
      ...(platform ? { platform } : {}),
      ...(post.kind ? { kind: post.kind } : {}),
      ...(post.alignment ? { alignment: post.alignment } : {}),
      status: post.status,
      ...(post.duplicateOf ? { duplicateOf: post.duplicateOf } : {}),
      collectedAt: post.collectedAt,
      ...(published !== undefined ? { publishedAt: new Date(published).toISOString() } : {}),
      dateBasis: basis,
      ...(post.gateVersion ? { gateVersion: post.gateVersion } : {}),
      ownSearch: post.ownSearch,
      ...(post.judgedAt ? { judgedAt: post.judgedAt } : {}),
      recordedAt: at.now,
      ageHours: Math.round(((Date.parse(at.now) - collected) / 3_600_000) * 100) / 100,
      backfilled:
        Date.parse(post.judgedAt ?? post.collectedAt) < began ||
        collected < began - FIRST_READING_MS,
    },
    mentions: [...subjectsOf(post)].map(([subject, filed]) => ({
      postId: post.id,
      subject,
      filed,
      late: false,
      writtenAt: at.now,
    })),
  };
}

/**
 * What a post already recorded is tied to now and was not when its mentions were written: mostly a
 * reading the queue filed days later. One it is no longer tied to stays, and is not looked at.
 * `matchedOnly` are those of `mentioned` that no row says were filed: a filing on one of them is new.
 */
export function lateMentions(
  post: PostLinks,
  mentioned: readonly string[],
  now: string,
  matchedOnly: readonly string[] = [],
): RadarMention[] {
  const known = new Set(mentioned);
  const matched = new Set(matchedOnly);
  return [...subjectsOf(post)]
    .filter(([subject, filed]) => !known.has(subject) || (filed && matched.has(subject)))
    .map(([subject, filed]) => ({ postId: post.id, subject, filed, late: true, writtenAt: now }));
}
