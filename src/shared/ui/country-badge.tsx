import { countryName, isKnownCountry } from "@/entities/normalization/country";
import { cn } from "@/lib/utils";

/** ISO 3166-1 alpha-2 → flag-icons `fi-xx` class (SVG sprites, works in Chrome on Windows). */
function flagIconClass(code: string): string | null {
  const iso = code.trim().toUpperCase();
  // The set has none for the Soviet Union, and a class it does not know draws an empty gap.
  if (!/^[A-Z]{2}$/.test(iso) || iso === "SU") return null;
  return `fi fi-${iso.toLowerCase()}`;
}

/**
 * The flag alone, for a dense list: the country's name on hover, a dash when it is not known. What
 * has no flag in the set (NATO, the Soviet Union) is written out.
 */
export function CountryFlag({ code }: { code: string }) {
  const iso = code.trim().toUpperCase();
  const unknown = !isKnownCountry(code);
  const fi = unknown ? null : flagIconClass(iso);
  const name = unknown ? "Unknown origin" : countryName(code);
  return (
    <span role="img" aria-label={name} title={name} className="relative z-10 inline-flex">
      {fi ? (
        <span aria-hidden className={cn(fi, "text-base leading-none")} />
      ) : (
        <span aria-hidden className="text-muted-foreground">
          {unknown ? "–" : iso}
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
  // The flag set's own "unknown" is a blank white flag, which reads as a country's.
  if (!isKnownCountry(code))
    return (
      <span className={cn("whitespace-nowrap text-muted-foreground", className)}>Unknown</span>
    );
  const fi = flagIconClass(code);
  if (!fi && !showCode) return null;

  return (
    <span className={cn("inline-flex items-center gap-1.5", className)} title={iso}>
      {fi && (
        <span
          className={cn(fi, "inline-block shrink-0 align-middle text-base leading-none")}
          aria-hidden
        />
      )}
      {showCode && <span className="font-mono text-[0.92em]">{iso}</span>}
    </span>
  );
}
