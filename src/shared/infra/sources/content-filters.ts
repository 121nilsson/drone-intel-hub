/**
 * What is taken out of a collected text before anything reads it: whole paragraphs that are the
 * page's own furniture, and nothing else.
 *
 * A paragraph goes only when all of it is such a line. The patterns here used to run over the whole
 * text and reach from one common word to the next (`/About[\s\S]*?Us/gi`), so "a range of about
 * 2,000 km, Russian officials said" lost everything between "about" and "Rus". On 219 archived
 * articles fetched again on 2026-12-29 that had removed 24 % of the text and 60 of 397 measured
 * figures, and it joined the halves of two sentences into one that no source wrote. So: no pattern
 * without both ends anchored, and no pattern that crosses a line break. A furniture line that slips
 * through costs a few characters; a sentence taken out is never seen again.
 */

/** The version of the article reader, stamped on every post it collects (`RawDispatch.textReader`). */
export const TEXT_READER = 2;

/** A line longer than this is prose, whatever it opens with. */
const MAX_FURNITURE_CHARS = 160;

const FURNITURE: readonly RegExp[] = [
  /^(?:advertisement|sponsored(?: content| by)?|promoted|ad)[.:]?$/i,
  /^(?:this website|this site|we) uses? cookies\b.*$/i,
  /^(?:copyright\b|©).*$/i,
  /^all rights reserved[.]?$/i,
  /^leave a (?:comment|reply)[.]?$/i,
  /^(?:\d+ )?comments?$/i,
  /^skip to (?:main )?content$/i,
  /^view profile$/i,
  /^(?:other topics of interest|discover more from .{1,60}|read (?:also|more|next)|згадки в матеріалі|читайте також|читайте также)[:.]?$/iu,
  /^(?:privacy policy|terms of (?:use|service)|contact us|about us)(?:\s*[|·•-]\s*(?:privacy policy|terms of (?:use|service)|contact us|about us))*$/i,
];

/** A call to the reader. A feed can put one in front of the news on the same line, so none with a figure. */
const CALL: readonly RegExp[] = [
  /^(?:please )?(?:subscribe|sign up)\b.*\b(?:newsletter|e-?mail|inbox|posts|updates|channel)s?\b.*$/i,
  /^(?:join|follow) us\b.*$/i,
  /^follow our coverage\b.*$/i,
  /^share (?:this|on)\b.*$/i,
  /^contact the author\b.*$/i,
];

/**
 * A heading that ends the article: what follows is about other articles. Matched whole. Only headings
 * that stand after an article: "Other topics of interest" (Kyiv Post) and "Згадки в матеріалі"
 * (Militarnyi) head a box inside or before one, so they are furniture and the text after them stays.
 */
const OTHER_STORIES =
  /^(?:latest news|related (?:articles?|news|posts?|stories)|more (?:news|stories)|you (?:may|might) also like|recommended for you|trending now|схожі (?:новини|статті)|похожие (?:новости|статьи))[:.]?$/iu;

const isFurniture = (line: string): boolean =>
  line.length <= MAX_FURNITURE_CHARS &&
  (FURNITURE.some((re) => re.test(line)) || (!/\d/.test(line) && CALL.some((re) => re.test(line))));

/** An article's paragraphs without the page's furniture, and without what follows its end. */
export function articleParagraphs(paragraphs: readonly string[], minChars = 400): string[] {
  const out: string[] = [];
  let chars = 0;
  for (const p of paragraphs) {
    const line = p.trim();
    // Only once there is an article to end: a page can open with "Latest news" above its headline.
    if (chars >= minChars && OTHER_STORIES.test(line)) break;
    if (!line || isFurniture(line)) continue;
    out.push(p);
    chars += line.length;
  }
  return out;
}

const tidy = (text: string) =>
  text
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[^\S\n]{50,}/g, " ")
    .trim();

/** A feed item's text, line by line. */
export const filterGeneralContent = (text: string): string =>
  tidy(
    text
      .split("\n")
      .filter((l) => !isFurniture(l.trim()))
      .join("\n"),
  );

/** A Telegram post is its author's own words: only the formatting marks go, never a line. */
export const filterTelegramContent = (text: string): string =>
  tidy(text.replace(/\*{2,}|_{2,}/g, ""));

export function getFilterForPlatform(platform: string): (text: string) => string {
  return platform === "Telegram" ? filterTelegramContent : filterGeneralContent;
}
