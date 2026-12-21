import { countryName } from "@/entities/normalization/country";
import { cn } from "@/lib/utils";

/** ISO 3166-1 alpha-2 → flag-icons `fi-xx` class (SVG sprites, works in Chrome on Windows). */
function flagIconClass(code: string): string | null {
  const iso = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(iso)) return null;
  return `fi fi-${iso.toLowerCase()}`;
}

/** The flag alone, for a dense list: the country's name on hover, a dash when it is not known. */
export function CountryFlag({ code }: { code: string }) {
  const iso = code.trim().toUpperCase();
  const unknown = !iso || iso === "??" || iso === "XX";
  const fi = unknown ? null : flagIconClass(iso);
  const name = unknown ? "Unknown origin" : countryName(code);
  return (
    <span role="img" aria-label={name} title={name} className="relative z-10 inline-flex">
      {fi ? (
        <span aria-hidden className={cn(fi, "text-base leading-none")} />
      ) : (
        <span aria-hidden className="text-muted-foreground">
          –
        </span>
      )}
    </span>
  );
}

export function CountryBadge({
  code,
  showCode = true,
  className,
}: {
  code: string;
  showCode?: boolean;
  className?: string;
}) {
  const iso = code.trim().toUpperCase();
  if (code === "??") code = "xx";
  const fi = flagIconClass(code);

  return (
    <span className={cn("inline-flex items-center gap-1.5", className)} title={iso}>
      {fi ? (
        <span
          className={cn(fi, "inline-block shrink-0 align-middle text-base leading-none")}
          aria-hidden
        />
      ) : (
        <span
          className="inline-block size-3 shrink-0 rounded-sm border border-border bg-muted"
          aria-hidden
        />
      )}
      {showCode && <span className="font-mono text-[0.92em]">{iso}</span>}
    </span>
  );
}
