import type { ReactNode } from "react";
import { DisclosureButton, DisclosureChevron } from "@/shared/ui/disclosure-row";

/**
 * A section of a long page that stays closed until asked for: a bar that says what is in it, and
 * the section's own panels under it once open (use-open-sections.ts).
 */
export function SectionFold({
  id,
  title,
  description,
  open,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  description: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div id={id} className="scroll-mt-(--panel-scroll-offset) space-y-3">
      <DisclosureButton
        open={open}
        onToggle={onToggle}
        controls={open ? `${id}-detail` : undefined}
        className="flex w-full items-start gap-2.5 rounded-lg border border-border bg-card px-(--panel-pad) py-3 text-left shadow-xs"
      >
        <span className="flex h-5 shrink-0 items-center">
          <DisclosureChevron open={open} />
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-medium">{title}</span>
          <span className="block text-xs text-muted-foreground">{description}</span>
        </span>
      </DisclosureButton>
      {open && (
        <div id={`${id}-detail`} className="space-y-6">
          {children}
        </div>
      )}
    </div>
  );
}
