import { cn } from "@/lib/utils";

export type EyebrowTone = "muted" | "accent" | "primary" | "danger";

const eyebrowTones: Record<EyebrowTone, string> = {
  muted: "text-muted-foreground",
  accent: "text-accent",
  primary: "text-primary",
  danger: "text-destructive",
};

/**
 * The label look as a class string, for an element that must stay its own tag (a <summary>, a
 * table head) but should read as the same label as Eyebrow.
 */
export function eyebrowClass({
  tone = "muted",
  className,
}: { tone?: EyebrowTone; className?: string | undefined } = {}) {
  return cn(
    "font-mono text-2xs font-medium uppercase tracking-[0.095em]",
    eyebrowTones[tone],
    className,
  );
}
