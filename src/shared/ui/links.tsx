import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useSystemNames } from "@/shared/infra/use-services";

import { shortUrl } from "./link-text";

/** Whether it is a web page. A feed's own words end up here, and "data:" and the like are links too. */
const isWeb = (u: string | undefined): u is string => !!u && /^https?:\/\//i.test(u);

/**
 * External link that always truncates within its container (mobile-safe). What is no web address is
 * shown as text.
 */
export function ExternalSourceLink({
  href,
  children,
  className,
}: {
  href: string;
  children?: ReactNode;
  className?: string | undefined;
}) {
  if (!isWeb(href))
    return (
      <span className={cn("min-w-0 [overflow-wrap:anywhere]", className)}>{children ?? href}</span>
    );
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={href}
      className={cn(
        "inline-flex min-w-0 max-w-full items-center gap-1 font-medium text-primary underline-offset-[3px] hover:underline",
        className,
      )}
    >
      <span className="min-w-0 truncate">{children ?? shortUrl(href)}</span>
      <span aria-hidden className="shrink-0">
        ↗
      </span>
    </a>
  );
}

/** The chip look for a link to somewhere in the app (a dossier, the queue): SystemChip and the like. */
export const chipLinkClass =
  "inline-flex min-w-0 max-w-full items-center rounded-sm border border-border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/25 hover:bg-selected hover:text-primary pointer-coarse:min-h-8";

/**
 * A system's name as the pages show it, where no hook can be called: in a table's columns. `name` is
 * for an entry the catalogue does not hold.
 */
export function ShownName({ id, name }: { id: string; name: string }) {
  return useSystemNames().of({ id, name });
}

/**
 * Compact chip linking to a system dossier; long names truncate. It shows what the catalogue calls the
 * entry today, and the name it is given only for one the catalogue does not hold. The original
 * is written out where another entry is shown alike: a chip may say which of two is kept.
 */
export function SystemChip({
  id,
  name,
  className,
}: {
  id: string;
  name: string;
  className?: string | undefined;
}) {
  const names = useSystemNames();
  const shown = names.of({ id, name });
  const original = names.original(id);
  return (
    <Link
      to="/systems/$id"
      params={{ id }}
      title={original ? `${shown} (${original})` : shown}
      className={cn(chipLinkClass, className)}
    >
      <span className="truncate">{names.text({ id, name })}</span>
    </Link>
  );
}

/** To the Links page with one thing in the middle; `focus` is from entities/link-graph/address.ts. */
export function ExploreLink({
  focus,
  children = "Explore links",
}: {
  focus: string;
  children?: ReactNode;
}) {
  return (
    <Link
      to="/links"
      search={{ focus }}
      className="inline-flex items-center text-xs font-medium text-primary underline-offset-[3px] hover:underline pointer-coarse:min-h-9"
    >
      {children}
    </Link>
  );
}

/** Source label: URLs become a truncated external link, other text wraps safely. */
export function SourceRef({
  source,
  href,
  className,
}: {
  source?: string | undefined;
  href?: string | undefined;
  className?: string | undefined;
}) {
  const s = (source ?? "").trim();
  const url = isWeb(s) ? s : href;
  if (isWeb(url)) {
    return (
      <ExternalSourceLink href={url} className={className}>
        {s && !isWeb(s) ? s : shortUrl(url)}
      </ExternalSourceLink>
    );
  }
  return <span className={cn("break-words [overflow-wrap:anywhere]", className)}>{s || "?"}</span>;
}
