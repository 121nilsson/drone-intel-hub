export const compact = (n: number) =>
  n.toLocaleString("en", { notation: "compact", maximumFractionDigits: 2 });
export const exact = (n: number) => n.toLocaleString("en", { maximumFractionDigits: 2 });
export const duration = (ms: number) =>
  ms < 1000 ? Math.round(ms) + " ms" : (ms / 1000).toFixed(1) + " s";
export const color = (index: number) =>
  index < 5 ? "var(--chart-" + (index + 1) + ")" : "var(--muted-foreground)";
export const axis = { fontSize: 11, fill: "var(--muted-foreground)" };
export const tip = {
  background: "var(--card)",
  border: "1px solid var(--border)",
  fontSize: 12,
  color: "var(--foreground)",
  maxWidth: "min(310px,75vw)",
  overflowWrap: "anywhere" as const,
};
/** Recharts 3 sorts a tooltip by name; a constant keeps the order the series are drawn in. */
export const drawnOrder = () => 0;
