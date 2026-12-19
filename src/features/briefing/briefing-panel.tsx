import type { ComponentProps } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Panel } from "@/shared/ui/primitives";

export function BriefingPanel({
  icon: Icon,
  title,
  className,
  ...props
}: ComponentProps<typeof Panel> & { icon: LucideIcon }) {
  return (
    <Panel
      {...props}
      className={cn(
        "rounded-lg bg-card shadow-xs [overflow-wrap:anywhere] backdrop-blur-none",
        "[&>header]:min-h-14 [&>header]:gap-y-2",
        className,
      )}
      title={
        <span className="flex items-center gap-2 font-sans text-base font-semibold tracking-tight text-foreground normal-case">
          <Icon className="size-[1.125rem] shrink-0 text-primary" aria-hidden />
          {title}
        </span>
      }
    />
  );
}
