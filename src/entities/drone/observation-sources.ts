/**
 * The posts behind one stored part, payload or sensor. An entry holds one row however many posts
 * state it; the row itself is one post's reading, and `also` keeps the others', so that reading one
 * post again (or taking it out of the entry) removes what that post said and no more. Pure.
 */

interface Observed<T> {
  sourceId?: string;
  evidence?: string;
  /** Put back by an analyst: no re-reading takes it out. */
  kept?: { by: "analyst"; at: string };
  /** The same thing as other posts state it, each as its own reading. */
  also?: T[];
}

/** Other posts' readings one row keeps. Beyond these a post adds nothing to it. */
export const MAX_ALSO = 5;

/** The row's own reading and those it keeps, none of them holding others. */
export function readingsOf<T extends Observed<T>>(row: T): T[] {
  if (!row.also?.length) return [row];
  const { also, ...own } = row;
  return [own as T, ...also];
}

/**
 * Of a row's readings (`readingsOf`), those that count as reports of it. One stored without its post is not one more when it
 * has no quote, or the quote of a reading that names its post: it may be that very post's.
 */
export function reportsOf<T extends Observed<T>>(readings: readonly T[]): readonly T[] {
  const sourced = readings.filter((r) => r.sourceId);
  if (!sourced.length) return readings;
  const quotes = new Set(sourced.map((r) => r.evidence?.trim()));
  return readings.filter(
    (r) => r.sourceId || (r.evidence?.trim() && !quotes.has(r.evidence.trim())),
  );
}

/** One row of several readings: the one that says most, the earliest of equals. */
function rowOf<T extends Observed<T>>(readings: T[], says: (value: T) => number): T {
  const lead = readings.reduce((best, r) => (says(r) > says(best) ? r : best));
  const also = readings.filter((r) => r !== lead);
  return also.length ? { ...lead, also } : lead;
}

function joined<T extends Observed<T>>(row: T, incoming: T, says: (value: T) => number): T {
  // Without a post of its own a reading could never be taken back: the row stays as it is.
  if (row.kept || !incoming.sourceId) return row;
  const readings = readingsOf(row);
  const replace = (i: number, by: T) =>
    rowOf(
      readings.map((r, n) => (n === i ? by : r)),
      says,
    );
  const same = readings.findIndex((r) => r.sourceId === incoming.sourceId);
  if (same >= 0) return says(incoming) > says(readings[same]!) ? replace(same, incoming) : row;
  if (readings.length > MAX_ALSO) return row;
  return rowOf([...readings, incoming], says);
}

/** How the readings of one list are told apart and ranked. */
export interface ObservationRules<T> {
  key: (value: T) => string;
  /** How much a reading states: the row shows the one that states most, the earliest of equals. */
  says?: (value: T) => number;
  /** Whether two readings with one key may be one row; unset: always. */
  joins?: (row: T, reading: T) => boolean;
}

/**
 * `current` with a post's readings added: a new row for what it lacks, and the post recorded on the
 * row it has.
 */
export function addObservations<T extends Observed<T>>(
  current: readonly T[],
  incoming: readonly T[],
  { key, says = () => 0, joins = () => true }: ObservationRules<T>,
  sourceId?: string,
): T[] {
  const out = [...current];
  const at = new Map<string, number[]>();
  const place = (v: T, i: number) => at.set(key(v), [...(at.get(key(v)) ?? []), i]);
  out.forEach(place);
  for (const value of incoming)
    for (const reading of readingsOf(value)) {
      const stamped = sourceId && !reading.sourceId ? { ...reading, sourceId } : reading;
      const i = at.get(key(stamped))?.find((n) => joins(out[n]!, stamped));
      if (i !== undefined) out[i] = joined(out[i]!, stamped, says);
      else {
        place(stamped, out.length);
        out.push(stamped);
      }
    }
  return out;
}

/** The rows without the readings `mine` names. The same array when nothing goes. */
export function withoutReadings<T extends Observed<T>>(
  rows: T[],
  mine: (reading: T) => boolean,
  says: (value: T) => number = () => 0,
): T[] {
  let changed = false;
  const out = rows.flatMap((row): T[] => {
    if (row.kept) return [row];
    const readings = readingsOf(row);
    const left = readings.filter((r) => !mine(r));
    if (left.length === readings.length) return [row];
    changed = true;
    return left.length ? [rowOf(left, says)] : [];
  });
  return changed ? out : rows;
}
