import { useId, useState, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Form controls with one look. Selects stay native on purpose: on a phone the OS picker is
 * easier to use than any custom listbox, and it needs no portal or focus management.
 */
export const formControlClass =
  "min-h-(--control) min-w-0 rounded-md border border-input bg-muted px-2.5 py-1.5 font-sans text-sm text-foreground placeholder:text-muted-foreground transition-colors hover:border-muted-foreground focus:border-ring disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-11 pointer-coarse:text-[16px]";

export function Input({ className, ...p }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={cn(formControlClass, "w-full", className)} />;
}

export function Textarea({ className, ...p }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...p} className={cn(formControlClass, "w-full py-2", className)} />;
}

export function Select({
  className,
  size = "md",
  ...p
}: Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "size"> & { size?: "sm" | "md" }) {
  return (
    <select
      {...p}
      className={cn(
        formControlClass,
        "app-select max-w-full cursor-pointer",
        size === "sm" && "min-h-[30px] px-2 py-1 text-xs",
        className,
      )}
    />
  );
}

/** A labelled control: the label is real (<label for>), the hint sits under the control. */
export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: (id: string) => ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <label htmlFor={id} className="block text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {children(id)}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * Search box with an icon and a clear button; the label is for screen readers only.
 *
 * What is typed shows at once, and the value takes over when it has caught up. Where the value is the
 * page's address it comes back after the event: React then put the old text back first, and the caret
 * went to the end, so the second letter typed into the middle of a search landed last.
 */
export function SearchInput({
  value,
  onChange,
  placeholder,
  label,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label: string;
  className?: string;
}) {
  const id = useId();
  const [typed, setTyped] = useState<string>();
  if (typed !== undefined && typed === value) setTyped(undefined);
  const shown = typed ?? value;
  const change = (next: string) => {
    setTyped(next);
    onChange(next);
  };
  return (
    <div
      className={cn(
        // The inner input drops its own outline, so the box carries the focus ring instead.
        formControlClass,
        "flex items-center gap-2 py-0 focus-within:border-ring focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring",
        className,
      )}
    >
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <input
        id={id}
        type="search"
        value={shown}
        onChange={(e) => change(e.target.value)}
        // A value that never became what was typed is the truth again once the field is left.
        onBlur={() => setTyped(undefined)}
        placeholder={placeholder}
        className="min-h-[calc(var(--control)-2px)] min-w-0 flex-1 bg-transparent py-1.5 outline-none placeholder:text-muted-foreground pointer-coarse:min-h-[42px] [&::-webkit-search-cancel-button]:hidden"
      />
      {shown && (
        <button
          type="button"
          onClick={() => change("")}
          className="-mr-1 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-card hover:text-foreground pointer-coarse:size-10"
          aria-label={`Clear ${label.toLowerCase()}`}
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}
