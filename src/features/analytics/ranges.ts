import { bucket, day } from "@/entities/analytics/charts";
export const periods = ["24h", "7d", "14d", "30d", "90d", "6m", "1y", "All", "Custom"];
export function range(now: number, period: string, from: string, to: string) {
  if (period === "Custom")
    return { start: Date.parse(from), end: Math.min(now, Date.parse(to) + day) };
  const d = new Date(now);
  if (period === "6m" || period === "1y") {
    const date = d.getUTCDate();
    d.setUTCMonth(d.getUTCMonth() - (period === "6m" ? 6 : 12), 1);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(date, last));
    return { start: d.getTime(), end: now };
  }
  return {
    start: period === "All" ? 0 : now - (period === "24h" ? 1 : parseInt(period)) * day,
    end: now,
  };
}
export const asDate = (n: number) => bucket(n, "day");
export const inputClass =
  "max-w-full rounded-sm border border-border bg-background px-2 py-1.5 text-xs text-foreground";
