import type { JSONValue } from "postgres";
import type { PicturePost } from "@/entities/media/gallery";
import type {
  ImageMark,
  ImageMime,
  ImageReading,
  ImageVerdict,
  MediaAsset,
  JunkScreen,
  KindCheck,
  PeopleScreen,
} from "@/entities/media/types";
import type { ImageView } from "@/shared/contracts/image-library";
import type { FirstPost, MediaRepo } from "@/shared/contracts/media-store";
import { sanitizeJson } from "@/shared/infra/json-sanitize";
import { isReadAsUseful } from "./junk-filter-repo.server";
import { db } from "@/shared/infra/postgres/db.server";

interface Row {
  id: string;
  mime: ImageMime;
  bytes: string | number;
  width: number;
  height: number;
  phash: string | null;
  thumb: boolean;
  stored_at: Date;
  first_dispatch_id: string;
  removed_at: Date | null;
  removed_by: "analyst" | "sweep" | null;
  reading: ImageReading | null;
  read_attempts: number;
  verdicts: Record<string, ImageVerdict> | null;
  mark: ImageMark | null;
  screen: PeopleScreen | null;
  junk: JunkScreen | null;
  kind_check: KindCheck | null;
}

const COLUMNS = `id, mime, bytes, width, height, phash, thumb, stored_at, first_dispatch_id,
  removed_at, removed_by, reading, read_attempts, verdicts, mark, screen, junk, kind_check`;

const someVerdicts = (v: Record<string, ImageVerdict> | null | undefined) =>
  v && Object.keys(v).length ? v : undefined;

const toAsset = (r: Row): MediaAsset => ({
  id: r.id,
  mime: r.mime,
  bytes: Number(r.bytes),
  width: r.width,
  height: r.height,
  ...(r.phash ? { phash: r.phash } : {}),
  thumb: r.thumb,
  storedAt: new Date(r.stored_at).toISOString(),
  firstDispatchId: r.first_dispatch_id,
  ...(r.removed_at && r.removed_by
    ? { removed: { at: new Date(r.removed_at).toISOString(), by: r.removed_by } }
    : {}),
  ...(r.reading ? { reading: r.reading } : {}),
  ...(r.read_attempts ? { readAttempts: r.read_attempts } : {}),
  ...(someVerdicts(r.verdicts) ? { verdicts: r.verdicts! } : {}),
  ...(r.mark ? { mark: r.mark } : {}),
  ...(r.screen ? { screen: r.screen } : {}),
  ...(r.junk ? { junk: r.junk } : {}),
  ...(r.kind_check ? { kindCheck: r.kind_check } : {}),
});

/** The entries a picture has a thumb up for. */
const fitting = (a: MediaAsset) =>
  Object.entries(a.verdicts ?? {}).flatMap(([id, v]) => (v.verdict === "fits" ? [id] : []));

const PAIR_SLICE = 1_000;
/** Of a post's text, what `filingOf` can read as a headline and then some. */
const OPENING_CHARS = 400;

/** A feed writes a date its own way ("Thu, 24 Dec 2026 ..."). */
const isoOr = (raw: string | undefined, otherwise: string): string => {
  const at = Date.parse(raw ?? "");
  return Number.isFinite(at) ? new Date(at).toISOString() : otherwise;
};

/** PostgreSQL adapter for MediaRepo (migrations/036). */
export function createPostgresMediaRepo(): MediaRepo {
  const sql = () => db();

  const firstPosts = async (assets: readonly MediaAsset[]): Promise<Map<string, FirstPost>> => {
    const ids = [...new Set(assets.map((a) => a.firstDispatchId))];
    if (!ids.length) return new Map();
    const rows = await sql()<
      (Omit<FirstPost, "publishedAt" | "createdAt"> & { published: string | null; at: Date })[]
    >`
      select id, coalesce(data->>'sourceName', '') as "sourceName", coalesce(data->>'url', '') as url,
             left(ltrim(coalesce(data->>'text', ''), E' \\t\\r\\n'), ${OPENING_CHARS}) as text,
             data->>'publishedAt' as published, created_at as at,
             coalesce(data->'droneIds', '[]'::jsonb) as "droneIds"
        from dispatches where id = any(${ids})`;
    return new Map(
      rows.map(({ published, at, ...post }) => [
        post.id,
        {
          ...post,
          ...(published ? { publishedAt: published } : {}),
          createdAt: new Date(at).toISOString(),
        },
      ]),
    );
  };

  return {
    async get(id) {
      const rows = await sql()<Row[]>`
        select ${sql().unsafe(COLUMNS)} from media_assets where id = ${id}`;
      return rows[0] ? toAsset(rows[0]) : null;
    },

    async postsWithPictures(droneIds) {
      if (droneIds && !droneIds.length) return [];
      // One containment test per entry, which the index on `data` answers.
      const filed = droneIds
        ? sql()`and data @> any(${droneIds.map((id) => JSON.stringify({ droneIds: [id] }))}::text[]::jsonb[])`
        : sql()``;
      const rows = await sql()<
        (Omit<PicturePost, "publishedAt" | "createdAt"> & { published: string | null; at: Date })[]
      >`
        select id, coalesce(data->>'sourceName', '') as "sourceName", coalesce(data->>'url', '') as url,
               left(ltrim(coalesce(data->>'text', ''), E' \\t\\r\\n'), ${OPENING_CHARS}) as text,
               data->>'publishedAt' as published, created_at as at,
               coalesce(data->'droneIds', '[]'::jsonb) as "droneIds", data->'media' as media
          from dispatches
         where jsonb_path_exists(data, '$.media[*].asset') ${filed}
         order by created_at desc, id`;
      return rows.map(({ published, at, ...post }) => ({
        ...post,
        ...(published ? { publishedAt: published } : {}),
        createdAt: new Date(at).toISOString(),
      }));
    },

    async getMany(ids) {
      if (!ids.length) return [];
      const rows = await sql()<Row[]>`
        select ${sql().unsafe(COLUMNS)} from media_assets where id = any(${[...ids]})`;
      return rows.map(toAsset);
    },

    async insert(a) {
      await sql()`insert into media_assets
          (id, mime, bytes, width, height, phash, thumb, stored_at, first_dispatch_id)
        values (${a.id}, ${a.mime}, ${a.bytes}, ${a.width}, ${a.height}, ${a.phash ?? null},
                ${a.thumb}, ${a.storedAt}, ${a.firstDispatchId})
        on conflict (id) do nothing`;
    },

    async markRemoved(id, by, at, refuseCopies = true) {
      // An analyst's removal also drops the reading: nothing read from a removed image stays shown.
      await sql()`update media_assets
           set removed_at = ${at}, removed_by = ${by}, refuse_copies = ${refuseCopies},
               reading = case when ${by} = 'analyst' then null else reading end,
               screen = case when ${by} = 'analyst' then null else screen end
         where id = ${id}`;
      if (by === "analyst") await sql()`delete from media_vectors where asset_id = ${id}`;
    },

    async removedPhotos() {
      const rows = await sql()<{ phash: string }[]>`
        select phash from media_assets 
         where removed_by = 'analyst' and refuse_copies and phash is not null`;
      return rows.map((r) => r.phash);
    },

    async restore(a) {
      await sql()`update media_assets
           set removed_at = null, removed_by = null, stored_at = ${a.storedAt},
               mime = ${a.mime}, bytes = ${a.bytes}, width = ${a.width}, height = ${a.height},
               phash = ${a.phash ?? null}, thumb = ${a.thumb}
         where id = ${a.id} and removed_by = 'sweep'`;
    },

    async storedBytes() {
      const [r] = await sql()<{ today: string | null; total: string | null }[]>`
        select coalesce(sum(bytes) filter (
                 where (stored_at at time zone 'UTC')::date = (now() at time zone 'UTC')::date), 0)
                 as today,
               coalesce(sum(bytes), 0) as total
          from media_assets where removed_at is null`;
      return { today: Number(r?.today ?? 0), total: Number(r?.total ?? 0) };
    },

    async stats(days) {
      const [t] = await sql()<
        { files: string; bytes: string; removed: string; read: string; unread: string }[]
      >`select count(*) filter (where removed_at is null) as files,
               coalesce(sum(bytes) filter (where removed_at is null), 0) as bytes,
               count(*) filter (where removed_at is not null) as removed,
               count(*) filter (where removed_at is null and reading is not null) as read,
               count(*) filter (where removed_at is null and reading is null) as unread
          from media_assets`;
      const byDay = await sql()<{ day: string; files: string; bytes: string }[]>`
        select to_char(stored_at at time zone 'UTC', 'YYYY-MM-DD') as day,
               count(*) as files, coalesce(sum(bytes), 0) as bytes
          from media_assets
         where removed_at is null
           and stored_at >= (now() at time zone 'UTC')::date - (${Math.max(1, days)}::int - 1)
         group by 1 order by 1 desc`;
      return {
        files: Number(t?.files ?? 0),
        bytes: Number(t?.bytes ?? 0),
        removed: Number(t?.removed ?? 0),
        read: Number(t?.read ?? 0),
        unread: Number(t?.unread ?? 0),
        byDay: byDay.map((d) => ({ day: d.day, files: Number(d.files), bytes: Number(d.bytes) })),
      };
    },

    async orphans(before, limit) {
      const rows = await sql()<{ id: string }[]>`
        select a.id from media_assets a
         where a.removed_at is null and a.stored_at < ${before}
           -- One an analyst linked to a system stays on its page when the post goes.
           and not coalesce(
             jsonb_path_exists(a.verdicts, '$.* ? (@.verdict == "fits")'), false)
           and a.id not in (
             select m->>'asset'
               from dispatches d,
                    jsonb_array_elements(
                      case when jsonb_typeof(d.data->'media') = 'array'
                           then d.data->'media' else '[]'::jsonb end) m
              where m->>'asset' is not null)
         order by a.stored_at
         limit ${limit}`;
      return rows.map((r) => r.id);
    },

    async unhashed(mimes, maxPixels, limit) {
      if (!mimes.length) return [];
      const rows = await sql()<Row[]>`
        select ${sql().unsafe(COLUMNS)} from media_assets
         where phash is null and removed_at is null and mime = any(${[...mimes]})
           and width::bigint * height <= ${maxPixels}
         order by stored_at desc
         limit ${limit}`;
      return rows.map(toAsset);
    },

    async setFingerprint(id, phash, thumb) {
      await sql()`update media_assets set phash = ${phash}, thumb = ${thumb} where id = ${id}`;
    },

    async unread(limit) {
      const rows = await sql()<Row[]>`
        select ${sql().unsafe(COLUMNS)} from media_assets
         where reading is null and removed_at is null and read_attempts < 2
         order by stored_at desc limit ${limit}`;
      return rows.map(toAsset);
    },

    async setReading(id, reading) {
      await sql()`update media_assets
           set reading = ${sql().json(sanitizeJson(reading as unknown as JSONValue))},
               read_at = ${reading.at}
         where id = ${id}`;
    },

    async noteReadFailure(id) {
      await sql()`update media_assets set read_attempts = read_attempts + 1 where id = ${id}`;
    },

    async comparedPairs(ids, version) {
      if (!ids.length) return [];
      return await sql()<{ a: string; b: string }[]>`
        select a, b from media_pairs
         where (a = any(${[...ids]}) or b = any(${[...ids]}))
           and (version = ${version} or rejected_at is not null)`;
    },

    async savePairs(pairs, version, run) {
      // In slices: one statement takes at most 65,534 parameters, and a row has eight.
      for (let i = 0; i < pairs.length; i += PAIR_SLICE) {
        const rows = pairs.slice(i, i + PAIR_SLICE).map((p) => ({ ...p, version, run }));
        await sql()`
        insert into media_pairs ${sql()(rows, "a", "b", "same", "score", "detail", "cover", "version", "run")}
        on conflict (a, b) do update
           set same = excluded.same, score = excluded.score, detail = excluded.detail,
               cover = excluded.cover, version = excluded.version, run = excluded.run,
               compared_at = now()
         where media_pairs.rejected_at is null`;
      }
    },

    async copiesOf(ids) {
      const out = new Map<string, string[]>();
      if (!ids.length) return out;
      const rows = await sql()<{ a: string; b: string }[]>`
        select a, b from media_pairs
         where same and rejected_at is null
           and (a = any(${[...ids]}) or b = any(${[...ids]}))`;
      const wanted = new Set(ids);
      for (const { a, b } of rows)
        for (const [x, y] of [
          [a, b],
          [b, a],
        ] as const)
          if (wanted.has(x)) out.set(x, [...(out.get(x) ?? []), y]);
      return out;
    },

    async rejectPairs(run, at) {
      const rows = await sql()`
        update media_pairs set rejected_at = ${at}
         where run = ${run} and same and rejected_at is null
     returning a`;
      return rows.length;
    },

    async withResemblance(limit) {
      const rows = await sql()<Row[]>`
        select ${sql().unsafe(COLUMNS)} from media_assets
         where jsonb_typeof(reading->'resembles') = 'object'
           and not (reading->'resembles' ? 'withdrawn')
         order by read_at desc nulls last limit ${limit}`;
      return rows.map(toAsset);
    },

    async resembling(droneId, limit) {
      const rows = await sql()<Row[]>`
        select ${sql().unsafe(COLUMNS)} from media_assets
         where removed_at is null
           and reading->'resembles'->>'droneId' = ${droneId}
           and not (reading->'resembles' ? 'withdrawn')
         order by read_at desc nulls last limit ${limit}`;
      return rows.map(toAsset);
    },

    async setVerdict(id, droneId, verdict, at) {
      // One key per entry, changed in place, so two thumbs on two pages never overwrite each other.
      const rows = verdict
        ? await sql()<{ verdicts: Record<string, ImageVerdict> | null }[]>`
            update media_assets
               set verdicts = coalesce(verdicts, '{}'::jsonb)
                   || jsonb_build_object(${droneId}::text,
                        jsonb_build_object('verdict', ${verdict}::text, 'at', ${at}::text))
             where id = ${id}
         returning verdicts`
        : await sql()<{ verdicts: Record<string, ImageVerdict> | null }[]>`
            update media_assets
               set verdicts = nullif(coalesce(verdicts, '{}'::jsonb) - ${droneId}::text, '{}'::jsonb)
             where id = ${id}
         returning verdicts`;
      return rows[0] ? (rows[0].verdicts ?? {}) : null;
    },

    async library({ view, droneIds, offset }, size, acting, mistakes, junkVersion) {
      const version = String(acting?.version ?? "");
      const fits = () =>
        sql()`coalesce(jsonb_path_exists(verdicts, '$.* ? (@.verdict == "fits")'), false)`;
      const unsaid = () => sql()`reading is null and mark is null and not ${fits()}`;
      const screened = () => sql()`(${unsaid()} and screen->>'version' = ${version})`;
      const among = (ids: readonly string[] = []) => sql()`id = any(${[...ids]}::text[])`;
      // One statement of what each view holds, for the counts and for the page.
      const views: Record<ImageView, () => ReturnType<typeof unsaid>> = {
        all: () => sql()`true`,
        set_aside: () =>
          sql()`(${screened()} and (screen->>'people')::boolean and not (screen ? 'released'))`,
        junk: () => sql()`(mark is null and not ${fits()}
          and junk->>'version' = ${String(junkVersion ?? "")} and (junk->>'junk')::boolean
          and not (junk ? 'released') and not ${isReadAsUseful()})`,
        unsure: screened,
        missed: () => among(mistakes?.missed),
        wrong: () => among(mistakes?.wrong),
        people: () =>
          sql()`(mark->>'value' = 'hide' or (mark is null and reading->>'kind' = 'people'))`,
        unread: () => sql()`reading is null`,
        marked: () => sql()`mark is not null`,
        linked: fits,
      };
      const ids = [...(droneIds ?? [])];
      const scope = droneIds
        ? sql()`removed_at is null and (
            id in (select m->>'asset'
                     from dispatches d,
                          jsonb_array_elements(
                            case when jsonb_typeof(d.data->'media') = 'array'
                                 then d.data->'media' else '[]'::jsonb end) m
                    where d.data @> any(${ids.map((id) => JSON.stringify({ droneIds: [id] }))}::text[]::jsonb[]))
            or exists (select 1 from unnest(${ids}::text[]) e
                        where verdicts->e->>'verdict' = 'fits'))`
        : sql()`removed_at is null`;
      const doubt = sql()`abs((screen->>'score')::float8 - ${acting?.threshold ?? 0}::float8)`;
      const order =
        view === "unsure" || view === "set_aside"
          ? sql()`${doubt},`
          : view === "junk"
            ? sql()`(junk->>'score')::float8,`
            : view === "missed" || view === "wrong"
              ? sql()`array_position(${[...(mistakes?.[view] ?? [])]}::text[], id),`
              : sql()``;
      const [[n], rows] = await Promise.all([
        sql()<Record<ImageView, string>[]>`
          select count(*) as all,
                 count(*) filter (where ${views.set_aside()}) as set_aside,
                 count(*) filter (where ${views.junk()}) as junk,
                 count(*) filter (where ${views.unsure()}) as unsure,
                 count(*) filter (where ${views.missed()}) as missed,
                 count(*) filter (where ${views.wrong()}) as wrong,
                 count(*) filter (where ${views.people()}) as people,
                 count(*) filter (where ${views.unread()}) as unread,
                 count(*) filter (where ${views.marked()}) as marked,
                 count(*) filter (where ${views.linked()}) as linked
            from media_assets where ${scope}`,
        sql()<Row[]>`
          select ${sql().unsafe(COLUMNS)} from media_assets
           where ${scope} and ${views[view]()}
           order by ${order} stored_at desc, id
           limit ${size} offset ${offset}`,
      ]);
      const counts = Object.fromEntries(
        Object.keys(views).map((v) => [v, Number(n?.[v as ImageView] ?? 0)]),
      ) as Record<ImageView, number>;
      const assets = rows.map(toAsset);
      const posts = await firstPosts(assets);
      return {
        total: counts[view],
        counts,
        images: assets.map((asset) => {
          const p = posts.get(asset.firstDispatchId);
          return {
            asset,
            droneIds: p?.droneIds ?? [],
            post: p
              ? {
                  id: p.id,
                  sourceName: p.sourceName,
                  url: p.url,
                  at: isoOr(p.publishedAt, p.createdAt),
                  opening: p.text,
                }
              : null,
          };
        }),
      };
    },

    async linked(droneIds) {
      const rows = await sql()<Row[]>`
        select ${sql().unsafe(COLUMNS)} from media_assets
         where removed_at is null
           and jsonb_path_exists(verdicts, '$.* ? (@.verdict == "fits")')`;
      const wanted = droneIds && new Set(droneIds);
      const found = rows.map(toAsset).flatMap((asset) => {
        const to = fitting(asset).filter((id) => !wanted || wanted.has(id));
        return to.length ? [{ asset, droneIds: to }] : [];
      });
      const posts = await firstPosts(found.map((f) => f.asset));
      return found.map((f) => ({ ...f, post: posts.get(f.asset.firstDispatchId) ?? null }));
    },
  };
}
