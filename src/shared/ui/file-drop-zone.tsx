import { useId, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Textarea } from "./fields";

/**
 * A text box that also takes a dropped file (read as text) or dropped text, with one quiet status
 * line under it. The dashed edge says it accepts drops; it lights up while something is held over
 * it. The status describes the box rather than naming it, so its name stays the label while the
 * status changes with every keystroke.
 */
export function FileDropZone({
  value,
  onChange,
  label,
  placeholder,
  rows = 8,
  status,
}: {
  value: string;
  onChange: (text: string) => void;
  /** The visible label, also the textarea's accessible name. */
  label: ReactNode;
  placeholder?: string | undefined;
  rows?: number;
  /** One line under the box: what was detected, what will happen. */
  status?: ReactNode;
}) {
  const [over, setOver] = useState(false);
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label htmlFor={`${id}-box`} className="text-xs text-muted-foreground">
        {label}
      </label>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const file = e.dataTransfer.files?.[0];
          if (file) {
            const reader = new FileReader();
            reader.onload = () => onChange(String(reader.result ?? ""));
            reader.readAsText(file);
            return;
          }
          const text = e.dataTransfer.getData("text/plain");
          if (text) onChange(text);
        }}
        className={cn(
          "rounded-md border border-dashed transition-colors",
          over ? "border-primary bg-selected" : "border-input/60 bg-background",
        )}
      >
        <Textarea
          id={`${id}-box`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={rows}
          placeholder={over ? "Drop to load" : placeholder}
          aria-describedby={status ? `${id}-status` : undefined}
          className="resize-y border-0 bg-transparent p-3 leading-relaxed hover:border-0"
        />
      </div>
      <p
        id={`${id}-status`}
        aria-live="polite"
        className="min-h-4 text-xs text-muted-foreground [overflow-wrap:anywhere]"
      >
        {status}
      </p>
    </div>
  );
}
