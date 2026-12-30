import { Link } from "@tanstack/react-router";
import { Image as ImageIcon } from "lucide-react";
import { memo } from "react";
import { evidenceOf, evidenceText } from "@/entities/drone/evidence";
import { headlineFigures, type HeadlineFigure } from "@/entities/drone/headline-figure";
import type { Drone } from "@/entities/drone/types";
import { countryName, isKnownCountry } from "@/entities/normalization/country";
import { imageAlt, startsBlurred } from "@/entities/media/gallery";
import { pictureNote, type SystemPicture } from "@/entities/media/system-picture";
import { mediaUrl } from "@/entities/media/types";
import { cn } from "@/lib/utils";
import { CountryBadge, CountryFlag } from "@/shared/ui/country-badge";
import { useImageBlur, useSystemPicture } from "@/shared/ui/media";
import { Card, Eyebrow, Num, Sparkline } from "@/shared/ui/primitives";
import { TimeAgo } from "@/shared/ui/time-ago";
import { useSeen } from "@/shared/ui/use-seen";
import { figureParts, sourcesText } from "./card-figures";
import { cardLine, systemLine } from "./catalog-list";
import { useSystemNames } from "@/shared/infra/use-services";

/** How firmly a figure stands, in words: the same on a card as in the list. */
function FigureStanding({ f }: { f: HeadlineFigure }) {
  return (
    <>
      {sourcesText(f.sources)}
      {f.unitNotEvidenced && " · unit not evidenced"}
      {f.disputed && (
        <>
          {" · "}
          <span className="text-destructive">disputed</span>
        </>
      )}
      {f.unconfirmed && (
        <>
          {" · "}
          <span className="text-warning">unconfirmed</span>
        </>
      )}
    </>
  );
}

/** The figure itself: the number leads, its unit follows small. */
function FigureValue({ f, large = false }: { f: HeadlineFigure; large?: boolean }) {
  const p = figureParts(f.display);
  if (p.text !== undefined) return <span className="text-sm font-medium">{p.text}</span>;
  return (
    <span className="whitespace-nowrap">
      <Num className={large ? "text-xl font-semibold tracking-tight" : "text-sm font-semibold"}>
        {p.value}
      </Num>
      {p.unit && <span className="text-xs text-muted-foreground"> {p.unit}</span>}
    </span>
  );
}

/** The system's best figure for its kind, or those asked for, with how firmly each stands. */
export function Headline({ figures }: { figures: readonly HeadlineFigure[] }) {
  if (!figures.length)
    return <span className="text-xs text-muted-foreground">No headline figure</span>;
  return figures.map((h) => (
    <span key={h.semantic} className="block min-w-0">
      <FigureValue f={h} />
      <span className="block text-xs text-muted-foreground">
        {h.label} · <FigureStanding f={h} />
      </span>
    </span>
  ));
}

/** How many of the system's measures are confirmed; nothing where there is nothing to confirm. */
export function EvidenceCell({ d }: { d: Drone }) {
  const e = evidenceOf(d);
  if (e.level === "none") return null;
  return (
    <span className={e.level === "confirmed" ? "text-success" : "text-muted-foreground"}>
      {evidenceText(e)}
    </span>
  );
}

export function SystemName({ d }: { d: Drone }) {
  const names = useSystemNames();
  const original = names.original(d.id);
  return (
    <span className="block min-w-0">
      <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
        <Link to="/systems/$id" params={{ id: d.id }} className="font-semibold hover:text-primary">
          {names.of(d)}
        </Link>
        {original && <span className="font-mono text-xs text-muted-foreground">{original}</span>}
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
      <div className="col-span-2 min-w-0 space-y-0.5 @xl/table:col-span-1 @xl/table:col-start-2 @xl/table:row-start-1">
        <Headline figures={figures} />
        <div className="flex flex-wrap items-center gap-x-2 text-xs">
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
      {picture ? (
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
      ) : (
        // An empty box reads as a fault while the picture is being chosen.
        <span aria-hidden className="absolute inset-0 grid place-items-center">
          <ImageIcon className="size-5 text-muted-foreground/40" />
        </span>
      )}
    </div>
  );
}

/** Flags shown before the rest of the users become a number: a card is no list of countries. */
const USERS_SHOWN = 5;

/**
 * The countries on record as users. The flags lie above the card's link, so that hovering names
 * them; the row is therefore a link of its own to the same page, skipped by the keyboard.
 */
function Users({ d }: { d: Drone }) {
  const known = d.operators.filter(isKnownCountry);
  if (!known.length) return null;
  const rest = known.slice(USERS_SHOWN);
  return (
    <Link
      to="/systems/$id"
      params={{ id: d.id }}
      tabIndex={-1}
      className="relative z-10 flex flex-wrap items-center gap-1.5 text-muted-foreground"
    >
      Used by
      {known.slice(0, USERS_SHOWN).map((code) => (
        <CountryFlag key={code} code={code} />
      ))}
      {rest.length > 0 && (
        <span title={rest.map(countryName).join(", ")}>
          <span aria-hidden>+{rest.length}</span>
          <span className="sr-only">{rest.map(countryName).join(", ")}</span>
        </span>
      )}
    </Link>
  );
}

/**
 * One system as a card: what it is, the two figures that say most about what it can do, who uses
 * it and how much is confirmed. Other names, radio links and counterparts are on its own page. The
 * name's link covers the card, so the whole of it opens the system.
 */
export const CatalogCard = memo(function CatalogCard({
  d,
  pictures,
  asked,
}: {
  d: Drone;
  /** The figures the filters ask about, shown instead of the card's own two. */
  asked?: readonly HeadlineFigure[] | undefined;
  pictures: readonly SystemPicture[] | undefined;
}) {
  const names = useSystemNames();
  const figures = asked ?? headlineFigures(d, 2);
  return (
    <Card interactive as="article" className="relative flex-row">
      {pictures && <CardPicture d={d} choices={pictures} />}
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-(--panel-pad)">
        <div className="min-w-0">
          <h3 className="break-words font-semibold">
            <Link
              to="/systems/$id"
              params={{ id: d.id }}
              className="after:absolute after:inset-0 hover:text-primary"
            >
              {names.of(d)}
            </Link>
          </h3>
          <p className="text-xs text-muted-foreground">
            {isKnownCountry(d.origin) && (
              <CountryBadge code={d.origin} showCode={false} className="mr-1.5" />
            )}
            {cardLine(d)}
          </p>
        </div>
        {figures.length ? (
          <ul className="flex flex-wrap gap-x-6 gap-y-2">
            {figures.map((f) => (
              <li key={f.semantic} className="min-w-0">
                <FigureValue f={f} large />
                <span className="block text-xs">{f.label}</span>
                <span className="block text-xs text-muted-foreground">
                  <FigureStanding f={f} />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">No headline figure</p>
        )}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs">
          <Users d={d} />
          <span className="ml-auto">
            <EvidenceCell d={d} />
          </span>
        </div>
      </div>
    </Card>
  );
});
