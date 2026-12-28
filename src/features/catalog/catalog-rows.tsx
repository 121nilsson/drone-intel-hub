import { Link } from "@tanstack/react-router";
import { memo } from "react";
import { evidenceOf, evidenceText } from "@/entities/drone/evidence";
import type { HeadlineFigure } from "@/entities/drone/headline-figure";
import type { Drone } from "@/entities/drone/types";
import { linkIsFiber } from "@/entities/normalization/rf";
import { imageAlt, startsBlurred } from "@/entities/media/gallery";
import { pictureNote, type SystemPicture } from "@/entities/media/system-picture";
import { mediaUrl } from "@/entities/media/types";
import { cn } from "@/lib/utils";
import { CountryBadge } from "@/shared/ui/country-badge";
import { useImageBlur, useSystemPicture } from "@/shared/ui/media";
import { Card, Eyebrow, Num, Sparkline, Tag } from "@/shared/ui/primitives";
import { TimeAgo } from "@/shared/ui/time-ago";
import { useSeen } from "@/shared/ui/use-seen";
import { cardFigures, figureState, figureText } from "./card-figures";
import { systemLine } from "./catalog-list";

/** The system's best figure for its kind, or those asked for, with how firmly each stands. */
export function Headline({ figures }: { figures: readonly HeadlineFigure[] }) {
  if (!figures.length) return <span className="text-muted-foreground">No headline figure</span>;
  return figures.map((h) => (
    <span key={h.semantic} className="block">
      {figureText(h)}
      <span className="ml-1.5 text-muted-foreground">{figureState(h)}</span>
    </span>
  ));
}

/** How many of the system's measures are confirmed. */
export function EvidenceCell({ d }: { d: Drone }) {
  const e = evidenceOf(d);
  return (
    <span className={e.level === "confirmed" ? "text-success" : "text-muted-foreground"}>
      {evidenceText(e)}
    </span>
  );
}

export function SystemName({ d }: { d: Drone }) {
  return (
    <span className="block min-w-0">
      <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
        <Link to="/systems/$id" params={{ id: d.id }} className="font-semibold hover:text-primary">
          {d.name}
        </Link>
        {d.cyrillic && (
          <span className="font-mono text-xs text-muted-foreground">{d.cyrillic}</span>
        )}
        {d.systemClass === "family" && (
          <Eyebrow as="span" title="A family: the umbrella its variants point at">
            family
          </Eyebrow>
        )}
      </span>
      <span className="block text-xs text-muted-foreground">{systemLine(d)}</span>
    </span>
  );
}

/** Reports naming the system in the last 7 days: how many, and on which days. */
export function WeekReports({ series }: { series: number[] | undefined }) {
  const n = series?.reduce((a, b) => a + b, 0) ?? 0;
  if (!series || !n) return <span className="text-muted-foreground">0</span>;
  return (
    <span className="inline-flex items-center gap-2" title="Reports over the last 7 days">
      <Num>{n}</Num>
      <Sparkline values={series} />
    </span>
  );
}

/**
 * A row of the list where the table has no room. The name keeps the line; the figure stands beside
 * it or, on a phone, below.
 */
export function SystemRow({
  d,
  figures,
  reported,
}: {
  d: Drone;
  figures: readonly HeadlineFigure[];
  reported: string | undefined;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1 @xl/table:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_5rem]">
      <div className="min-w-0">
        <SystemName d={d} />
      </div>
      <div className="text-right font-mono text-xs text-muted-foreground @xl/table:col-start-3 @xl/table:row-start-1">
        <TimeAgo iso={reported} />
      </div>
      <div className="col-span-2 min-w-0 space-y-0.5 font-mono text-xs text-foreground/80 @xl/table:col-span-1 @xl/table:col-start-2 @xl/table:row-start-1">
        <div>
          <Headline figures={figures} />
        </div>
        <div className="flex flex-wrap items-center gap-x-2">
          <CountryBadge code={d.origin} />
          <EvidenceCell d={d} />
        </div>
      </div>
    </div>
  );
}

/**
 * A system's picture, asked for only once its card is near the screen. The space is kept until it
 * is known whether any of the pictures can stand for the system, and given up when none can.
 */
function CardPicture({ d, choices }: { d: Drone; choices: readonly SystemPicture[] }) {
  const [ref, seen] = useSeen<HTMLDivElement>();
  const { picture, ready } = useSystemPicture(d, choices, seen);
  const [blur] = useImageBlur();
  if (ready && !picture) return null;
  return (
    <div
      ref={ref}
      title={picture && pictureNote(picture)}
      className="relative w-24 shrink-0 overflow-hidden border-r border-border bg-muted sm:w-28"
    >
      {picture && (
        <img
          src={mediaUrl(picture.media.asset!, "thumb")}
          alt={imageAlt(picture.sourceName, picture.known)}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className={cn(
            "absolute inset-0 h-full w-full object-cover",
            startsBlurred(blur, picture.known) && "blur-md",
          )}
        />
      )}
    </div>
  );
}

/**
 * One system as a card. The name's link covers the card, so the whole of it opens the system and
 * Compare can still be its own link: a link inside a link is not valid markup.
 */
export const CatalogCard = memo(function CatalogCard({
  d,
  cp,
  pictures,
  asked,
}: {
  d: Drone;
  /** The figures the filters ask about, shown instead of the card's own two. */
  asked?: readonly HeadlineFigure[] | undefined;
  cp: Drone | undefined;
  pictures: readonly SystemPicture[] | undefined;
}) {
  const top = cardFigures(d, asked);
  const alias = [d.cyrillic, ...d.aliases].filter(Boolean).join(" · ");
  return (
    <Card interactive as="article" className="relative flex-row">
      {pictures && <CardPicture d={d} choices={pictures} />}
      <div className="flex min-w-0 flex-1 flex-col gap-2 p-(--panel-pad)">
        <div className="min-w-0">
          <h3 className="break-words font-semibold">
            <Link
              to="/systems/$id"
              params={{ id: d.id }}
              className="after:absolute after:inset-0 hover:text-primary"
            >
              {d.name}
            </Link>
          </h3>
          {alias && <p className="truncate text-sm text-muted-foreground">{alias}</p>}
          <p className="text-xs text-muted-foreground">
            <CountryBadge code={d.origin} /> · {systemLine(d)}
          </p>
        </div>
        <div className="break-words font-mono text-xs text-foreground/80">
          {top.length ? (
            <ul className="space-y-0.5">
              {top.map((x, i) => (
                <li key={i}>
                  {x.figure}
                  <span className="ml-1.5 text-muted-foreground">{x.state}</span>
                </li>
              ))}
            </ul>
          ) : (
            <span className="text-muted-foreground">No headline figure</span>
          )}
        </div>
        {(d.operators.length > 0 || d.rf.length > 0) && (
          <div className="flex flex-wrap gap-1.5">
            {d.operators.map((o) => (
              <Tag key={o} tone="accent" caps={false} mono={false}>
                Op <CountryBadge code={o} />
              </Tag>
            ))}
            {d.rf.slice(0, 3).map((r, i) => (
              <Tag key={i}>
                {linkIsFiber(r)
                  ? "fiber"
                  : r.freqMHz
                    ? `${r.role} ${r.freqMHz[0] === r.freqMHz[1] ? r.freqMHz[0] : r.freqMHz.join("–")} MHz`
                    : r.band}
              </Tag>
            ))}
          </div>
        )}
        <div className="mt-auto flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs">
          <EvidenceCell d={d} />
          {cp && (
            <Link
              to="/counterparts"
              search={{ a: d.id, b: cp.id }}
              className="relative z-10 font-semibold text-primary underline-offset-[3px] hover:underline"
            >
              Compare with {cp.name}
            </Link>
          )}
        </div>
      </div>
    </Card>
  );
});
