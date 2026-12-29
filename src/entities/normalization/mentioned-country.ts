const RUSSIA =
  /russia|russian|(?<!\p{L})(?:росс?и[ийяюес]|росс?і[йяюїєс]|рос\.|рособорон|ростех|росгвард)|москва/u;
const UKRAINE = /ukraine|(?<!\p{L})укр(?:а[иї]н|оборон|спец|зал[иі]з|\.)/u;

/**
 * The first of six countries a text mentions anywhere, in this order. A word in a post, not a
 * statement about a system: it says nothing of who built or uses what the post names.
 */
export function mentionedCountry(text: string): string | undefined {
  const t = text.toLowerCase();
  if (RUSSIA.test(t)) return "RU";
  if (UKRAINE.test(t)) return "UA";
  if (/iran|иран/.test(t)) return "IR";
  if (/china|китай/.test(t)) return "CN";
  if (/turkey|türkiye|turkiye|турция/.test(t)) return "TR";
  if (/israel/.test(t)) return "IL";
  return undefined;
}

/** Every country `mentionedCountry` can name. */
export const MENTIONABLE_COUNTRIES: ReadonlySet<string> = new Set([
  "RU",
  "UA",
  "IR",
  "CN",
  "TR",
  "IL",
]);
