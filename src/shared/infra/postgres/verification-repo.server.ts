import type { KnownAnswerRow } from "@/entities/drone/known-answers";
import type { ImageText } from "@/entities/dispatch/types";
import type { ChallengerControlRow } from "@/entities/drone/challenger";
import { REAL_ERROR_KINDS, type RealErrorAnswer } from "@/entities/drone/real-error-controls";
import type {
  ControlRecord,
  ControlVerdictRow,
  PostTextRow,
  VerificationPostRow,
  VerificationRepo,
} from "@/shared/contracts/verification-repo";
import { evidencePhotos, type DispatchMedia } from "@/entities/media/types";
import { db } from "@/shared/infra/postgres/db.server";

/** The image text of a stored post, from jsonb: only well-formed entries, anything else is dropped. */
const imageTextFrom = (value: unknown): ImageText[] =>
  (Array.isArray(value) ? (value as Partial<ImageText>[]) : []).flatMap((o) =>
    o && typeof o.asset === "string" && typeof o.text === "string"
      ? [
          {
            asset: o.asset,
            text: o.text,
            model: typeof o.model === "string" ? o.model : "",
            // Part of the reader's key: without it no figure from an image keeps the reader's vote.
            ...(typeof o.provider === "string" ? { provider: o.provider } : {}),
            at: typeof o.at === "string" ? o.at : "",
          },
        ]
      : [],
  );

type PostWithMedia = VerificationPostRow & { media: unknown };

/** The columns of a post a loop reads, for a query over `dispatches`. */
const postColumns = () => db()`id, data->>'sourceName' as "sourceName", data->>'url' as url,
           data->>'text' as text, content_hash as "contentHash",
           data->>'publishedAt' as "publishedAt", data->'media' as media,
           (data->'injectionSuspect' is not null) as "injectionSuspect",
           (data->'injectionReview'->>'verdict' = 'cleared') as "injectionCleared"`;

/** Reduced in TypeScript, so the rule for what counts as an evidence image is entities/media's. */
const withPhotos = (rows: readonly PostWithMedia[]): VerificationPostRow[] =>
  rows.map(({ media, ...row }) => {
    const photos = evidencePhotos(Array.isArray(media) ? (media as DispatchMedia[]) : undefined);
    return photos.length ? { ...row, photos } : row;
  });

/** PostgreSQL adapter for VerificationRepo. */
export function createPostgresVerificationRepo(): VerificationRepo {
  return {
    async postsForVerification(ids, urls) {
      // A post whose text is empty but whose images were read is a post too: its claims rest on it.
      const rows = await db()<(VerificationPostRow & { imageText: unknown })[]>`
    select id, data->>'sourceName' as "sourceName", data->>'url' as url, data->>'text' as text,
           data->'imageText' as "imageText", content_hash as "contentHash"
      from dispatches
     where ((coalesce(data->>'text', '') <> ''
             or (jsonb_typeof(data->'imageText') = 'array'
                 and jsonb_array_length(data->'imageText') > 0))
            and (id = any(${[...ids]}) or data->>'url' = any(${[...urls]})))
        or (content_hash is not null and id = any(${[...ids]}))`;
      return rows.map(({ imageText, ...row }) => {
        const images = imageTextFrom(imageText);
        return images.length ? { ...row, imageText: images } : row;
      });
    },

    async postTexts(ids) {
      return await db()<PostTextRow[]>`
            select id, data->>'text' as text, created_at, status from dispatches where id = any(${[...ids]})`;
    },

    async postsMentioning(term, limit) {
      // LIKE metacharacters in the term are literal: an alias may contain "_" or "%".
      const pattern = `%${term.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
      return withPhotos(
        await db()<PostWithMedia[]>`
    select ${postColumns()}
      from dispatches
     where coalesce(data->>'text', '') <> '' and data->>'text' ilike ${pattern}
       and status <> 'irrelevant'
     order by created_at desc
     limit ${limit}`,
      );
    },

    async postsFiledUnder(droneId, limit) {
      return withPhotos(
        await db()<PostWithMedia[]>`
    select ${postColumns()}
      from dispatches
     where data @> ${JSON.stringify({ droneIds: [droneId] })}::text::jsonb
       and coalesce(data->>'text', '') <> '' and status <> 'irrelevant'
     order by created_at desc
     limit ${limit}`,
      );
    },

    async postsNeverLookedAt(limit) {
      const rows = await db()<{ id: string }[]>`
    select id from dispatches
     where status = 'processed' and coalesce(data->>'text', '') <> ''
       and data->'textReader' is null and data->'archiveLook' is null
     order by created_at desc, id
     limit ${limit}`;
      return rows.map((r) => r.id);
    },

    async duplicatesNeverLookedAt(limit) {
      const rows = await db()<{ id: string }[]>`
    select id from dispatches
     where status = 'duplicate' and data->'duplicateBy' is null and data->'duplicateLook' is null
       -- Folded for its photo: only such a post had its picture stored before it became a duplicate.
       and not jsonb_path_exists(data, '$.media[*].asset')
     order by created_at desc, id
     limit ${limit}`;
      return rows.map((r) => r.id);
    },

    async pageDates(ids) {
      return await db()<{ id: string; publishedAt: string | null; asked: boolean }[]>`
    select id, nullif(data->>'publishedAt', '') as "publishedAt", data->'pageDate' is not null as asked
      from dispatches
     where id = any(${[...ids]})
     order by created_at desc, id`;
    },

    async askedClaimIds(entailmentVersion, kind) {
      const rows = kind
        ? await db()<{ claim_id: string }[]>`select claim_id from verifier_controls
            where entailment_version = ${entailmentVersion} and kind = ${kind}`
        : await db()<{ claim_id: string }[]>`select claim_id from verifier_controls
            where entailment_version = ${entailmentVersion}`;
      return rows.map((r) => r.claim_id);
    },

    async recordControl(c: ControlRecord) {
      await db()`insert into verifier_controls (kind, claim_id, drone_id, spec_key, family,
            language, source_id, true_value, altered_value, asked_drone_id, asked_attribute, verdict,
            span, provider, model, entailment_version)
          values (${c.kind}, ${c.claimId}, ${c.droneId}, ${c.specKey}, ${c.family},
            ${c.language}, ${c.sourceId}, ${c.trueValue},
            ${c.alteredValue}, ${c.askedDroneId}, ${c.askedAttribute ?? null}, ${c.verdict}, ${c.span}, ${c.provider},
            ${c.model}, ${c.entailmentVersion})
          on conflict (claim_id, entailment_version, kind) do nothing`;
    },

    async controlVerdicts(entailmentVersion) {
      return await db()<ControlVerdictRow[]>`
        select kind, verdict, family, language from verifier_controls
         where entailment_version = ${entailmentVersion} and kind in ('altered', 'true', 'wrong_system')`;
    },

    async realErrorVerdicts(entailmentVersion) {
      return await db()<RealErrorAnswer[]>`
        select kind, claim_id as "claimId", source_id as "sourceId", verdict, model
          from verifier_controls
         where entailment_version = ${entailmentVersion} and kind = any(${[...REAL_ERROR_KINDS]})`;
    },

    async knownAnswerRows(entailmentVersion) {
      return await db()<KnownAnswerRow[]>`
        select claim_id as "claimId", verdict, model from verifier_controls
         where entailment_version = ${entailmentVersion} and kind = 'known_answer'`;
    },

    async challengerVerdicts(entailmentVersion) {
      return await db()<ChallengerControlRow[]>`
        select verdict, family, language, model from verifier_controls
         where entailment_version = ${entailmentVersion} and kind = 'challenger_true'`;
    },

    async usedToday(purposes) {
      const [row] = await db()<{ input: string | null; output: string | null }[]>`
    select sum(input) as input, sum(output) as output from ai_token_usage
     where day = current_date and purpose = any(${[...purposes]})`;
      return { input: Number(row?.input ?? 0), output: Number(row?.output ?? 0) };
    },

    async emptyExpiredIrrelevantText(before, limit) {
      // The text lives in the jsonb document; the row's rev moves with it (see the contract).
      // The post's images go with its text: with no `media` left, nothing refers to the stored
      // bytes and the media sweep deletes them.
      const rows = await db()<{ id: string }[]>`
        update dispatches
           set data = jsonb_set(data, '{text}', '""'::jsonb) - 'media' - 'imageText', rev = rev + 1
         where id in (
           select id from dispatches
            where status = 'irrelevant' and coalesce(data->>'text', '') <> ''
              and coalesce(processed_at, created_at) < ${before}::timestamptz
            order by coalesce(processed_at, created_at)
            limit ${limit}
            for update skip locked)
        returning id`;
      return rows.length;
    },

    async recordUsage(purpose, used) {
      await db()`insert into ai_token_usage (day, purpose, input, output, calls)
    values (current_date, ${purpose}, ${used.input}, ${used.output}, 1)
    on conflict (day, purpose) do update
      set input = ai_token_usage.input + excluded.input,
          output = ai_token_usage.output + excluded.output,
          calls = ai_token_usage.calls + 1`;
    },
  };
}
