import { MIN_CHARS_FOR_DEDUPE } from "./simhash";
import type { ImageText, RawDispatch } from "./types";

/**
 * A post's text and the text a model read in its images, as one document for the readers that
 * should see both. `RawDispatch.text` stays what the source wrote; the image text is a model's
 * output and is always marked as such, so nothing downstream can mistake one for the other.
 *
 * Who reads which:
 * - `postText`: the relevance gate, the extractor and the evidence check. A figure on a spec card
 *   published as a picture is found like any other, and the verifier marks it as read from an image
 *   (check `image_text`), which keeps it unconfirmed until the image reader has earned a vote.
 * - `text` alone: the text fingerprint, the second reader, the identity gates and every search for
 *   reports that state something. A model's transcription is never one of the witnesses an
 *   identity gate counts, and the second reader never confirms one model's output by reading it.
 */

/** A post with this little text and at least one image is its pictures (`RawDispatch.mediaLed`). */
export const MEDIA_LED_MAX_CHARS = MIN_CHARS_FOR_DEDUPE;

/** Whether a post is media-led: images, and less text than the text fingerprint needs. */
export const isMediaLed = (text: string, mediaCount: number): boolean =>
  mediaCount > 0 && text.trim().length < MEDIA_LED_MAX_CHARS;

/** Image text kept on one post, in all. A wall of text in a picture is cut, not stored whole. */
export const MAX_IMAGE_TEXT_CHARS = 8_000;

/**
 * Who read a picture, as one string: the key the image reader's standing is kept under
 * (entities/drone/image-vote.ts). Brackets and line breaks are removed so it can sit in a header.
 */
export const imageReaderKey = (provider: string | undefined, model: string): string =>
  (provider ? `${provider}/${model}` : model).replace(/[[\]\r\n]/g, "").trim();

const HEADER_START = "[Text a model read in an image of this post, image ";

/** The line that opens each image's text. Fixed wording: `imageReaderOf` reads it back. */
export const imageTextHeader = (asset: string, reader?: string) =>
  `${HEADER_START}${asset.slice(0, 8)}${reader ? `, reader ${reader}` : ""}]`;

const HEADER_LINE =
  /^\[Text a model read in an image of this post, image [0-9a-f]{1,8}(?:, reader ([^\]\n]+))?\]$/;

/**
 * The text of a picture is written by whoever made the picture. A line in it that looks like the
 * header would let that text claim another reader, so its opening bracket is taken away.
 */
const withoutHeaders = (text: string) =>
  text
    .split("\n")
    .map((line) => (line.trimStart().startsWith(HEADER_START) ? line.replace("[", "(") : line))
    .join("\n");

type WithText = Pick<RawDispatch, "text" | "imageText">;

const usable = (entries: readonly ImageText[] | undefined) =>
  (entries ?? []).filter((e) => e.text.trim().length > 0);

/** Only what was read in the images, each under its header; "" when there is none. */
export function imageTextOf(d: Pick<RawDispatch, "imageText">): string {
  let left = MAX_IMAGE_TEXT_CHARS;
  const parts: string[] = [];
  for (const e of usable(d.imageText)) {
    if (left <= 0) break;
    const text = withoutHeaders(e.text.trim().slice(0, left));
    left -= text.length;
    parts.push(`${imageTextHeader(e.asset, imageReaderKey(e.provider, e.model))}\n${text}`);
  }
  return parts.join("\n\n");
}

/** The post's own text followed by what was read in its images. Equal to `text` when there is none. */
export function postText(d: WithText): string {
  const images = imageTextOf(d);
  if (!images) return d.text;
  return d.text.trim() ? `${d.text}\n\n${images}` : images;
}

/** NFKC, lower case, whitespace collapsed: the same folding the evidence check uses. */
const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Who read the image text that carries a quote: the reader named in the header of the section of
 * `imageText` (as `imageTextOf` wrote it) in which the quote is found. Undefined when no section
 * carries it or its header names no reader.
 */
export function imageReaderOf(imageText: string, quote: string): string | undefined {
  const q = fold(quote);
  if (!q) return undefined;
  let reader: string | undefined;
  let lines: string[] = [];
  const found = () => fold(lines.join("\n")).includes(q);
  for (const line of imageText.split("\n")) {
    const header = HEADER_LINE.exec(line);
    if (!header) {
      lines.push(line);
      continue;
    }
    if (lines.length && found()) return reader;
    reader = header[1]?.trim();
    lines = [];
  }
  return lines.length && found() ? reader : undefined;
}

/**
 * Where a quote is found: in the post's own text ("post"), only in the text read from one of its
 * images (that image's asset id), or nowhere (undefined). The post's own text wins: a quote found
 * in both rests on what the source wrote.
 */
export function quoteSource(d: WithText, quote: string): "post" | { image: string } | undefined {
  const q = fold(quote);
  if (!q) return undefined;
  if (fold(d.text).includes(q)) return "post";
  for (const e of usable(d.imageText)) if (fold(e.text).includes(q)) return { image: e.asset };
  // A quote that runs across the post and an image, or across two images, is found in neither.
  return undefined;
}
