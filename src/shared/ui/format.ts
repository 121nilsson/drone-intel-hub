// Shared number formatting for the evaluation and autonomy pages.
// Whole percent is the default: scores, agreement and coverage read at a glance.
export const pct = (n: number) => `${Math.round(n * 100)}%`;

// One decimal, for error bounds where a whole percent would hide the gap between
// the budget and the measured rate (audit page). A different rounding on purpose.
export const pctPrecise = (n: number) => `${(n * 100).toFixed(1)}%`;

// A stored ISO timestamp read to the minute, in the same shape the autonomy ledger shows: "2026-11-11 21:20".
export const dateTime = (iso: string) => iso.slice(0, 16).replace("T", " ");

// "Mar 2026", in UTC so the server's markup and the browser's agree.
export const monthYear = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

// Stored file sizes in plain units ("1.2 GB", "340 KB"), decimal like the budgets are set.
export const bytes = (n: number) =>
  n >= 1e9
    ? `${(n / 1e9).toFixed(1)} GB`
    : n >= 1e6
      ? `${(n / 1e6).toFixed(1)} MB`
      : n >= 1e3
        ? `${Math.round(n / 1e3)} KB`
        : `${n} B`;

// Tokens and other large counts, short: "13.3 M", "96 k", "812". One decimal where a digit less would
// round away a tenth of the figure.
export const shortCount = (n: number) => {
  const part = (v: number, unit: string) => `${v < 100 ? +v.toFixed(1) : Math.round(v)} ${unit}`;
  // 999,950 and up would read "1000 k".
  return n >= 999_950 ? part(n / 1e6, "M") : n >= 1000 ? part(n / 1000, "k") : `${n}`;
};

// A stored RF band as a person writes it: "2.4_GHz" reads "2.4 GHz", "200_MHz_to_6_GHz" reads
// "200 MHz to 6 GHz", "5 MHZ" reads "5 MHz". Only spacing and the unit's case change; the band is
// never reinterpreted. Two spellings that differ only in case or separators share `rfBandKey`
// (entities/normalization/rf-band.ts), which is what a list folds them by.
const RF_UNIT: Record<string, string> = { hz: "Hz", khz: "kHz", mhz: "MHz", ghz: "GHz" };
export const rfBandLabel = (raw: string) =>
  raw
    .replace(/_+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(\d)\s*(hz|khz|mhz|ghz)(?![\p{L}\p{N}])/giu, (_, n: string, u: string) => {
      return `${n} ${RF_UNIT[u.toLowerCase()]}`;
    });

/**
 * A figure as a list shows it, with separators in its thousands: "10186 km" reads "10,186 km".
 * Only a number with a unit after it, so a year stays a year.
 */
export const grouped = (figure: string): string =>
  figure.replace(
    /(?<![\d.,\p{L}-])(?!(?:19|20)\d\d\s?(?:years?|год|рок|рік|р\.))\d{4,}(?=(?:\.\d+)?(?:[–-]\d[\d.]*)?\s?[\p{L}%°])/gu,
    (n) => Number(n).toLocaleString("en-US"),
  );

/** The same for a spread, which has no unit after it: "1800–2500" reads "1,800–2,500". */
export const groupedSpread = (spread: string): string =>
  spread.replace(/(?<![\d.,])\d{4,}/g, (n) => Number(n).toLocaleString("en-US"));
