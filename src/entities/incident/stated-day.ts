/**
 * What a date wording says about the day when `resolveEventDate` gets no date out of it: a weekday
 * ("on Monday", "у понеділок"), or that it was some other day than the report's.
 */

const DAY_MS = 86_400_000;
/** Sunday first, as `getUTCDay` counts. */
const WEEKDAYS: readonly RegExp[] = [
  /(?<!\p{L})(?:sunday|воскресень|неділ[юяіи](?!\p{L}))/iu,
  /(?<!\p{L})(?:monday|понедельник|понеділ)/iu,
  /(?<!\p{L})(?:tuesday|вторник|вівтор)/iu,
  /(?<!\p{L})(?:wednesday|сред[ауы](?!\p{L})|серед[ауи](?!\p{L}))/iu,
  /(?<!\p{L})(?:thursday|четверг|четвер(?!\p{L}))/iu,
  /(?<!\p{L})(?:friday|пятниц|п['’ʼ]?ятниц)/iu,
  /(?<!\p{L})(?:saturday|суббот|субот)/iu,
];
/** "last Friday" can be a week further back, and "Fridays" is every one. */
const UNSURE_WEEKDAY =
  /last|next|previous|every|прошл|минул|следующ|наступн|кажд|кожн|days(?!\p{L})/iu;

/** The latest day with the stated weekday, up to the day of the report. */
export function weekdayBefore(wording: string | undefined, reportedOn: string): string | undefined {
  if (!wording || UNSURE_WEEKDAY.test(wording)) return undefined;
  const named = WEEKDAYS.flatMap((w, day) => (w.test(wording) ? [day] : []));
  const reported = Date.parse(reportedOn);
  if (named.length !== 1 || Number.isNaN(reported)) return undefined;
  const back = (new Date(reported).getUTCDay() - named[0]! + 7) % 7;
  // Tomorrow's weekday: the outlet is already in it, or means last week's.
  if (back === 6) return undefined;
  return new Date(reported - back * DAY_MS).toISOString().slice(0, 10);
}

/** "two days ago", "last week", "since 10 December": not the day of the report, and not known. */
const ANOTHER_DAY =
  /\d|(?<!\p{L})(?:ago|earlier|since|before|previous|recent|week|month|year|past|days|last(?! night)|назад|накануне|ранее|недел|месяц|год|недавн|позавч|прошл(?!ой ноч)|тому|тиж|місяц|рок|рік|нещодавн|напередодні|раніше|минул(?!ої ноч))/iu;

export const statesAnotherDay = (wording: string | undefined): boolean =>
  !!wording && (ANOTHER_DAY.test(wording) || WEEKDAYS.some((w) => w.test(wording)));
