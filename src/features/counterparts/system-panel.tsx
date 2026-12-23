import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { evidenceOf, evidenceText } from "@/entities/drone/evidence";
import { headlineFigures } from "@/entities/drone/headline-figure";
import type { Drone } from "@/entities/drone/types";
import { imageAlt, startsBlurred } from "@/entities/media/gallery";
import { systemPicture } from "@/entities/media/system-picture";
import { mediaUrl } from "@/entities/media/types";
import { cn } from "@/lib/utils";
import { useDispatches } from "@/shared/infra/use-services";
import { CountryBadge } from "@/shared/ui/country-badge";
import { SearchInput } from "@/shared/ui/fields";
import { grouped } from "@/shared/ui/format";
import { useImageBlur, useMediaAssets } from "@/shared/ui/media";
import { Btn, Panel, StandingTag, Tag } from "@/shared/ui/primitives";
import { findSystems } from "./find-systems";

/** Finds another system by name: a list of 1,500 names is searched, not scrolled. */
function SystemPicker({
  label,
  options,
  onPick,
}: {
  label: string;
  options: readonly Drone[];
  onPick: (id: string) => void;
}) {
  const [typed, setTyped] = useState("");
  const found = useMemo(() => findSystems(options, typed), [options, typed]);
  return (
    <div className="space-y-1.5">
      <SearchInput
        label={label}
        value={typed}
        onChange={setTyped}
        placeholder="Name of another system…"
      />
      {typed.trim() && (
        <ul aria-label={`${label}: matches`} className="divide-y divide-border inset-panel">
          {found.map((d) => (
            <li key={d.id}>
              <Btn
                variant="quiet"
                onClick={() => {
                  setTyped("");
                  onPick(d.id);
                }}
                className="h-auto w-full flex-wrap justify-between gap-x-3 py-1.5 text-left whitespace-normal"
              >
                <span className="min-w-0 font-medium">
                  {d.name}
                  {d.cyrillic && (
                    <span className="ml-2 font-mono text-xs text-muted-foreground">
                      {d.cyrillic}
                    </span>
                  )}
                </span>
                <span className="font-mono text-xs text-muted-foreground">
                  {d.domain} · {evidenceText(evidenceOf(d))}
                </span>
              </Btn>
            </li>
          ))}
          {!found.length && (
            <li className="px-3 py-2 text-sm text-muted-foreground">No system by that name.</li>
          )}
        </ul>
      )}
    </div>
  );
}

function Picture({ d }: { d: Drone }) {
  const dispatches = useDispatches();
  const picture = useMemo(() => systemPicture(dispatches, d), [dispatches, d]);
  const asset = picture?.media.asset;
  const known = useMediaAssets(asset ? [asset] : []).get(asset ?? "");
  const [blur] = useImageBlur();
  if (!picture || !asset || known?.removed) return null;
  return (
    <div
      title={`From a report by ${picture.sourceName} that names only this system`}
      className="aspect-[4/3] w-28 shrink-0 overflow-hidden rounded-md border border-border bg-muted sm:w-36"
    >
      <img
        src={mediaUrl(asset, "thumb")}
        alt={imageAlt(picture.sourceName, known)}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className={cn("h-full w-full object-cover", startsBlurred(blur, known) && "blur-md")}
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
              {d.name}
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
