import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { evidenceOf, evidenceText } from "@/entities/drone/evidence";
import { headlineFigures } from "@/entities/drone/headline-figure";
import type { Drone } from "@/entities/drone/types";
import { imageAlt, startsBlurred } from "@/entities/media/gallery";
import { entryIds, pictureNote, systemPictures, withLinked } from "@/entities/media/system-picture";
import { mediaUrl } from "@/entities/media/types";
import { cn } from "@/lib/utils";
import { useDispatches, useSystemNames } from "@/shared/infra/use-services";
import { CountryBadge } from "@/shared/ui/country-badge";
import { grouped } from "@/shared/ui/format";
import { useImageBlur, useLinkedPictures, useSystemPicture } from "@/shared/ui/media";
import { Panel, StandingTag, Tag } from "@/shared/ui/primitives";
import { SystemPicker } from "@/shared/ui/system-picker";

function Picture({ d }: { d: Drone }) {
  const dispatches = useDispatches();
  const linked = useLinkedPictures();
  const choices = useMemo(
    () => withLinked(systemPictures(dispatches, d), linked, entryIds(d)),
    [dispatches, linked, d],
  );
  const { picture } = useSystemPicture(d, choices);
  const [blur] = useImageBlur();
  if (!picture) return null;
  return (
    <div
      title={pictureNote(picture)}
      className="aspect-[4/3] w-28 shrink-0 overflow-hidden rounded-md border border-border bg-muted sm:w-36"
    >
      <img
        src={mediaUrl(picture.media.asset!, "thumb")}
        alt={imageAlt(picture.sourceName, picture.known)}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className={cn(
          "h-full w-full object-cover",
          startsBlurred(blur, picture.known) && "blur-md",
        )}
      />
    </div>
  );
}

/** One side of the comparison: which system, how much of it is confirmed, and how to change it. */
export function SystemPanel({
  d,
  label,
  options,
  onPick,
}: {
  d: Drone;
  label: string;
  options: readonly Drone[];
  onPick: (id: string) => void;
}) {
  const names = useSystemNames();
  const evidence = evidenceOf(d);
  const headlines = headlineFigures(d, 2);
  return (
    <Panel contentClassName="space-y-4">
      <SystemPicker label={label} options={options} onPick={onPick} />
      <div className="flex min-w-0 items-start gap-4">
        <Picture d={d} />
        <div className="min-w-0 flex-1 space-y-2">
          <h2 className="text-xl font-semibold">
            <Link to="/systems/$id" params={{ id: d.id }} className="hover:text-primary">
              {names.of(d)}
            </Link>
          </h2>
          <div className="flex flex-wrap gap-1.5">
            <Tag tone="primary">{d.domain}</Tag>
            <Tag caps={false} mono={false}>
              <CountryBadge code={d.origin} />
            </Tag>
            {d.operators.map((o) => (
              <Tag key={o} tone="accent" caps={false} mono={false}>
                Op <CountryBadge code={o} />
              </Tag>
            ))}
          </div>
          <p
            className={cn(
              "font-mono text-xs",
              evidence.level === "confirmed" ? "text-success" : "text-muted-foreground",
            )}
          >
            {evidence.figures ? `Figures: ${evidenceText(evidence)}` : "No figure recorded"}
          </p>
          {headlines.length > 0 && (
            <ul className="space-y-1 font-mono text-xs">
              {headlines.map((h) => (
                <li key={h.semantic} className="flex flex-wrap items-center gap-x-1.5">
                  {h.label} {grouped(h.display)}
                  {h.disputed && <StandingTag state="disputed" />}
                  {h.unconfirmed && <StandingTag state="unconfirmed" />}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Panel>
  );
}
