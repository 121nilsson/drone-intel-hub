import { readTime } from "@/entities/dispatch/post-time";
import { resolveEventDate } from "@/entities/drone/reported-events";

/**
 * The day an incident's date wording states, beyond what `resolveEventDate` reads: a weekday
 * ("on Monday", "у понеділок"), "a day earlier", or that it was some other day than the report's.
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

/** The day before the report's. Not "the day before yesterday", nor "the day before the attack". */
const DAY_EARLIER =
  /(?<!\p{L})(?:(?:a|one) day (?:earlier|before)|(?:the )?(?:previous day|day before))(?!\s+\p{L})|(?<!\p{L})(?:накануне|напередодні|дн[её]м (?:ранее|раніше))(?!\p{L})/iu;
const YEAR_EARLIER =
  /(?<!\p{L})(?:(?:a|one) year (?:earlier|ago|before)|last year|рік тому|роком раніше|минулого року|год(?:ом)? (?:назад|ранее)|в прошлом году|прошлого года)(?!\p{L})/iu;
/** "since 10 December" is when a count began. */
const SINCE = /^(?:since|з|із|с|со|від|от)\s/iu;

/**
 * The date of an incident by its wording: an ISO day, a month or a year. A post without a date of
 * its own is known only by the day it was read, which can be days later: against that day a
 * wording is read only where three days more would not change it, so "December 5" and not "today".
 */
export function statedDate(
  wording: string | undefined,
  publishedAt: string | undefined,
  reportedOn: string,
): string | undefined {
  if (!wording || SINCE.test(wording)) return undefined;
  const reported = Date.parse(reportedOn);
  if (readTime(publishedAt) === undefined) {
    if (Number.isNaN(reported)) return undefined;
    const [now, later] = [0, 3].map((days) =>
      resolveEventDate(wording, new Date(reported + days * DAY_MS).toISOString()),
    );
    return now === later ? now : undefined;
  }
  const date = resolveEventDate(wording, publishedAt) ?? weekdayBefore(wording, reportedOn);
  if (date || Number.isNaN(reported)) return date;
  if (DAY_EARLIER.test(wording)) return new Date(reported - DAY_MS).toISOString().slice(0, 10);
  if (YEAR_EARLIER.test(wording)) return String(new Date(reported).getUTCFullYear() - 1);
  return undefined;
}
