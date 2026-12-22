import { foldName } from "./place-name";

/**
 * Whether the place filed with a strike is where it was launched and not where it hit. Air force
 * summaries name the launch areas ("Iskander missiles from Russia's Bryansk region", "из воздушного
 * пространства Вологодской области"), and the extraction files them as the event's place. Drawn,
 * that would be an attack on Bryansk.
 */
const LAUNCH_PLACE =
  /launch (?:positions?|sites?|areas?|points?)|airspace|воздушн\p{L}* пространств|повітрян\p{L}* прост|пускова|пусков/iu;
const FROM = /(?:^|[^\p{L}])(?:from|out of|из|со|с|із|зі|з|звідки|откуда)(?=[^\p{L}])/giu;
const TOWARDS =
  /(?:^|[^\p{L}])(?:at|on|in|into|against|hit|struck|toward|towards|по|на|в|у)(?=[^\p{L}])/iu;
const FIRED =
  /launch|attack|fired|firing|missile|drone|strike|запус|запущ|випус|выпус|выпущ|випущ|атак|примен|застосув|удар|ракет|дрон|бпла|шахед/iu;

export function namesLaunchSite(quote: string, placeText: string): boolean {
  if (!FIRED.test(quote)) return false;
  const text = foldName(quote);
  // The first word of the place that carries its name, by its stem: the quote may inflect it.
  const word = placeText
    .split(/[^\p{L}'’ʼ]+/u)
    .filter((w) => /^\p{Lu}/u.test(w) && w.length >= 4)
    .map((w) => foldName(w).slice(0, 5))
    .find((w) => text.includes(w));
  if (!word) return false;
  const before = text.slice(Math.max(0, text.indexOf(word) - 60), text.indexOf(word));
  if (LAUNCH_PLACE.test(before)) return true;
  const last = [...before.matchAll(FROM)].at(-1);
  if (!last) return false;
  return !TOWARDS.test(before.slice(last.index + last[0].length));
}
