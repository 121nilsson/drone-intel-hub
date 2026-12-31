import type { RawDispatch } from "@/entities/dispatch/types";
import type { Candidate } from "@/entities/drone/types";
import type { ShownFigure } from "@/entities/radar/figures";
import {
  RECORDED_STATUSES,
  type ArchivedPost,
  type PostLinks,
  type RadarMention,
  type RadarPost,
} from "@/entities/radar/record";
import type { MonitoredSource } from "@/entities/source/types";
import type { RadarNight, RadarRepo } from "@/shared/contracts/radar";

/** The archive the recorder reads: tests change it between two runs, as the pipeline would. */
export interface Archive {
  posts: RawDispatch[];
  candidates: (Pick<Candidate, "id" | "dispatchId" | "status" | "resolvedInto"> &
    Partial<Pick<Candidate, "origins" | "photos" | "agedOut">> & {
      name?: string;
      operators?: string[];
    })[];
  sources: Pick<MonitoredSource, "id" | "platform" | "kind" | "alignment">[];
}

/** RadarRepo over plain arrays, with the adapter's promises: a row that exists is left alone. */
export function memoryRadar(archive: Archive) {
  const posts = new Map<string, RadarPost>();
  const mentions = new Map<string, RadarMention>();
  const nights = new Map<string, RadarNight>();
  /** Every page of posts asked for, by size. */
  const pages: number[] = [];
  /** Ids of posts whose rows the store does not take: one of them fails the statement it is in. */
  const refuses = new Set<string>();
  const taken = (ids: readonly string[]) => {
    const bad = ids.find((id) => refuses.has(id));
    if (bad) throw new Error(`refused ${bad}`);
  };

  const linksOf = (d: RawDispatch): PostLinks => ({
    id: d.id,
    ...(d.outcome ? { outcome: d.outcome } : {}),
    droneIds: d.droneIds ?? [],
    filedOn: archive.candidates.flatMap((c) =>
      (c.dispatchId === d.id || d.candidateIds?.includes(c.id)) &&
      (c.status === "merged" || c.status === "promoted") &&
      c.resolvedInto
        ? [c.resolvedInto]
        : [],
    ),
  });
  const archived = (d: RawDispatch): ArchivedPost => {
    const source = archive.sources.find((s) => s.id === d.sourceId);
    const semantics = d.provenance?.sourceTimestamp?.semantics;
    return {
      ...linksOf(d),
      sourceId: d.sourceId,
      sourceName: d.sourceName,
      status: d.status,
      collectedAt: d.createdAt,
      ...(d.processedAt ? { judgedAt: d.processedAt } : {}),
      ...(d.publishedAt ? { publishedAt: d.publishedAt } : {}),
      ...(semantics ? { semantics } : {}),
      ...(d.duplicateOf ? { duplicateOf: d.duplicateOf } : {}),
      ...(d.pageDate?.found === "date" ? { datedLater: true } : {}),
      ...(d.gateVersion ? { gateVersion: d.gateVersion } : {}),
      ownSearch: !!d.collectedBy,
      ...(source ? { platform: source.platform } : {}),
      ...(source?.kind ? { kind: source.kind } : {}),
      ...(source?.alignment ? { alignment: source.alignment } : {}),
    };
  };
  const add = (m: RadarMention): number => {
    const key = `${m.postId} ${m.subject} ${m.filed}`;
    if (mentions.has(key)) return 0;
    mentions.set(key, m);
    return 1;
  };
  const mentionsOf = (id: string) => [...mentions.values()].filter((m) => m.postId === id);

  const repo: RadarRepo = {
    available: true,
    recordingBegan: async () => [...posts.values()].map((p) => p.recordedAt).sort()[0] ?? null,
    async unrecorded(after, limit) {
      const page = archive.posts
        .filter((d) => (RECORDED_STATUSES as readonly string[]).includes(d.status))
        .filter((d) => d.id > after && !posts.has(d.id))
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .slice(0, limit)
        .map(archived);
      pages.push(page.length);
      return page;
    },
    async record(records) {
      taken(records.map((r) => r.post.postId));
      // As PostgreSQL does: a year of five digits is no timestamp, and the whole statement fails.
      for (const { post } of records)
        if (post.publishedAt && !/^\d{4}-/.test(post.publishedAt))
          throw new Error(`invalid input syntax for type timestamp: "${post.publishedAt}"`);
      const fresh = records.filter((r) => !posts.has(r.post.postId));
      let named = 0;
      for (const r of fresh) {
        posts.set(r.post.postId, r.post);
        for (const m of r.mentions) named += add(m);
      }
      const backfilled = fresh.filter((r) => r.post.backfilled).length;
      return { posts: fresh.length, mentions: named, backfilled };
    },
    async tiedSince(before) {
      return archive.posts
        .filter((d) => (posts.get(d.id)?.recordedAt ?? before) < before)
        .map((d) => {
          const rows = mentionsOf(d.id);
          const mentioned = [...new Set(rows.map((m) => m.subject))];
          const matchedOnly = mentioned.filter(
            (id) => !rows.some((m) => m.subject === id && m.filed),
          );
          return { ...linksOf(d), mentioned, matchedOnly };
        })
        .filter((p) => {
          const direct = p.outcome === "auto-merged" || p.outcome === "auto-promoted";
          const filed = [...p.filedOn, ...(direct ? p.droneIds : [])];
          return (
            [...p.droneIds, ...p.filedOn].some((id) => !p.mentioned.includes(id)) ||
            filed.some((id) => p.matchedOnly.includes(id))
          );
        });
    },
    async addMentions(rows) {
      taken(rows.map((m) => m.postId));
      return rows.reduce((n, m) => n + add(m), 0);
    },
    async waiting() {
      const n = (status: string) =>
        archive.posts.filter((d) => d.status === status && !posts.has(d.id)).length;
      return { pending: n("pending"), failed: n("failed") };
    },
    async recorded(since) {
      const shown = [...posts.values()].filter((p) => p.collectedAt >= since);
      return { posts: shown, mentions: shown.flatMap((p) => mentionsOf(p.postId)) };
    },
    async facts(since) {
      const shown = archive.posts.filter((d) => (posts.get(d.id)?.collectedAt ?? "") >= since);
      return new Map(
        shown.map((d) => {
          const read = archive.candidates.find((c) => c.dispatchId === d.id);
          return [
            d.id,
            {
              ...(d.contentHash ? { contentHash: d.contentHash } : {}),
              ...(read?.origins ? { origins: read.origins } : {}),
              ...(read?.photos ? { photos: read.photos } : {}),
              ...(d.pipelineVersion ? { reader: d.pipelineVersion } : {}),
              ...(d.degradedRead ? { degraded: true } : {}),
            },
          ];
        }),
      );
    },
    queuedNames: async () =>
      archive.candidates.flatMap((c) =>
        c.name && c.dispatchId && (c.status === "pending" || c.agedOut?.reason === "uncorroborated")
          ? [{ name: c.name, postId: c.dispatchId }]
          : [],
      ),
    operatorReadings: async () =>
      archive.candidates.flatMap((c) =>
        c.operators?.length && c.dispatchId && c.resolvedInto
          ? [
              {
                postId: c.dispatchId,
                subject: c.resolvedInto,
                reading: { ...(c.name ? { name: c.name } : {}), operators: c.operators },
              },
            ]
          : [],
      ),
    shownFigures: async (since, before) =>
      [...nights.values()]
        .filter((x) => x.night >= since && x.night < before)
        .flatMap((x) => {
          const { figures } = x.result as { figures?: ShownFigure };
          return figures ? [{ night: x.night, rows: figures.rows }] : [];
        })
        .sort((a, b) => a.night.localeCompare(b.night)),
    saveNight: async (night) => void nights.set(night.night, night),
    nights: async (limit) =>
      [...nights.values()].sort((a, b) => b.night.localeCompare(a.night)).slice(0, limit),
  };
  return { repo, posts, mentions, mentionsOf, pages, refuses };
}
