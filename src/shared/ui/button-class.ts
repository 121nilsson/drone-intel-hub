import { cn } from "@/lib/utils";

export type BtnVariant = "primary" | "ghost" | "danger" | "quiet" | "link";
export type BtnSize = "sm" | "md" | "icon";

export const buttonBase =
  "inline-flex max-w-full shrink-0 cursor-pointer items-center justify-center rounded-md border border-transparent text-left font-sans font-semibold transition-colors [overflow-wrap:anywhere] disabled:cursor-not-allowed disabled:opacity-50";

export const buttonLooks = {
  primary:
    "border-primary bg-primary text-primary-foreground hover:border-primary-hover hover:bg-primary-hover",
  ghost: "border-input bg-card text-foreground hover:border-muted-foreground hover:bg-secondary",
  danger:
    "border-destructive/55 bg-card text-destructive hover:border-destructive hover:bg-destructive/10",
  quiet: "text-muted-foreground hover:bg-muted hover:text-foreground",
  // An action inside a sentence ("No matches. Clear filters") reads as a link.
  link: "min-h-0 border-0 p-0 text-primary underline-offset-[3px] hover:underline pointer-coarse:min-h-0",
};

const buttonSizes = {
  sm: "min-h-[30px] gap-1.5 px-2.5 py-1 text-xs pointer-coarse:min-h-10",
  md: "min-h-(--control) gap-1.5 px-[13px] py-1.5 text-[13px] pointer-coarse:min-h-11",
  icon: "size-(--control) p-0 pointer-coarse:size-11",
};

/**
 * A router Link can use the same style as a button. Coarse pointers get larger targets.
 */
export function buttonClass({
  variant = "primary",
  size = "md",
  className,
}: { variant?: BtnVariant; size?: BtnSize; className?: string | undefined } = {}) {
  // Size before variant, so a variant that resets padding wins the merge.
  return cn(buttonBase, buttonSizes[size], buttonLooks[variant], className);
}
