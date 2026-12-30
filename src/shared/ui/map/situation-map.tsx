import { Maximize, Minus, Plus } from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import type { Incident } from "@/entities/incident/types";
import { cn } from "@/lib/utils";
import { placeWords } from "@/entities/incident/place-words";
import { eventsText, incidentDateText } from "@/shared/ui/event-labels";
import { Btn } from "@/shared/ui/primitives";
import type { MapGeometry } from "./geometry";
import { KindShape } from "./kind-symbol";
import { KIND_COLOUR } from "./kind-style";
import { cityDots, placeLabels } from "./labels";
import { areasOf, layOut, type PlacedMark } from "./layout";
import { MapLegend } from "./map-legend";
import {
  isArea,
  kindCounts,
  markName,
  marksOf,
  openingBox,
  UKRAINE_BOX,
  type MapMark,
} from "./marks";
import { inView, joinBoxes, toScreen } from "./projection";
import { useGeometry } from "./use-geometry";
import { useMapView, type MapHint } from "./use-map-view";

const HINTS: Record<MapHint, string> = {
  wheel: "Hold Ctrl or ⌘ and scroll to zoom",
  touch: "Use two fingers to move the map",
};

/** Region borders help from here on; further out they only thicken the coast. */
const REGIONS_FROM = 6;

/**
 * A map of incidents: one mark per place, drawn as exactly as the reports state it. The list beside
 * it is its text equivalent; the marks are buttons all the same.
 */
export function SituationMap({
  incidents,
  selected,
  onSelect,
  label,
  className,
  note,
}: {
  /** Those without a place are left out. */
  incidents: readonly Incident[];
  /** A place's id. */
  selected?: string | undefined;
  onSelect: (placeId: string | undefined) => void;
  /** What the map shows, for a screen reader. */
  label: string;
  /** Its height: the frame keeps it while the outlines load, so the page does not jump. */
  className?: string;
  /** Said over the map, such as that the events are still loading. */
  note?: ReactNode;
}) {
  const { geometry, failed, retry } = useGeometry();
  const marks = useMemo(
    () => (geometry ? marksOf(incidents, (r) => geometry.regions.get(r)?.box) : []),
    [incidents, geometry],
  );
  return (
    <div className="min-w-0">
      <div
        className={cn(
          "relative isolate overflow-hidden rounded-md border border-border bg-background",
          className,
        )}
      >
        {geometry ? (
          <MapFrame
            geometry={geometry}
            marks={marks}
            selected={selected}
            onSelect={onSelect}
            label={label}
          />
        ) : (
          <div className="grid size-full place-items-center p-4 text-center text-sm text-muted-foreground">
            {failed ? (
              <div role="alert" className="space-y-2">
                <p>The map could not be loaded. The events are still in the list.</p>
                <Btn variant="ghost" size="sm" onClick={retry}>
                  Try again
                </Btn>
              </div>
            ) : (
              <p role="status">Loading map…</p>
            )}
          </div>
        )}
        {note && (
          <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center px-14">
            <p className="rounded-md border border-border bg-card px-2.5 py-1 text-xs text-muted-foreground shadow-xs">
              {note}
            </p>
          </div>
        )}
      </div>
      <MapLegend marks={marks} />
    </div>
  );
}

function MapFrame({
  geometry,
  marks,
  selected,
  onSelect,
  label,
}: {
  geometry: MapGeometry;
  marks: readonly MapMark[];
  selected: string | undefined;
  onSelect: (placeId: string | undefined) => void;
  label: string;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const helpId = useId();
  const hatchId = `hatch-${useId()}`;
  const opening = useMemo(() => openingBox(marks), [marks]);
  const all = useMemo(() => joinBoxes(marks.map((m) => m.box)) ?? UKRAINE_BOX, [marks]);
  const { view, size, measured, now, hint, zoomIn, zoomOut, showAll, centre, handlers } =
    useMapView(frame, opening, all);
  const [pointed, setPointed] = useState<string>();

  const bringIntoView = useCallback(
    (m: MapMark) => {
      if (!inView(now.current.view, m.at, now.current.size, 30)) centre(m.at);
    },
    [now, centre],
  );
  // A chosen place is brought on screen; one that is there already stays put. The outlines can load
  // before the events, so a place in a link is waited for.
  const chosen = marks.find((m) => m.id === selected);
  const exists = !!chosen;
  useEffect(() => {
    if (chosen) bringIntoView(chosen);
    // Not on every new set of marks: a filter must not move the map under the reader.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, exists, measured, bringIntoView]);

  // One stop in the tab order, on screen when a mark is; the arrows step to the others from there.
  const [stop, setStop] = useState<string>();
  const onScreen = (m: MapMark | undefined) => m && inView(view, m.at, size, 0);
  const lastStop = marks.find((m) => m.id === stop);
  const tabStop = (
    onScreen(lastStop) ? lastStop : onScreen(chosen) ? chosen : (marks.find(onScreen) ?? marks[0])
  )?.id;

  const outside = marks
    .filter((m) => !inView(view, m.at, size, 0))
    .reduce((n, m) => n + m.incidents.length, 0);
  const active = marks.find((m) => m.id === pointed) ?? chosen;

  return (
    <>
      <div
        ref={frame}
        role="group"
        aria-label={label}
        aria-describedby={helpId}
        // The map takes keys once it has focus: arrows move it, + and - zoom.
        tabIndex={0}
        className="size-full cursor-grab touch-pan-y select-none focus-visible:-outline-offset-2 active:cursor-grabbing"
        {...handlers}
        onClick={() => selected && onSelect(undefined)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && selected) onSelect(undefined);
          else handlers.onKeyDown(e);
        }}
      >
        <p id={helpId} className="sr-only">
          Arrow keys move the map, plus and minus zoom, 0 shows every event. Tab goes to the marks.
        </p>
        <svg width="100%" height="100%" className="block">
          <defs>
            <pattern
              id={hatchId}
              width={6}
              height={6}
              patternUnits="userSpaceOnUse"
              patternTransform={`scale(${1 / view.k}) rotate(45)`}
            >
              <line y2={6} className="stroke-muted-foreground/70" strokeWidth={2.5} />
            </pattern>
          </defs>
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            <Land geometry={geometry} regions={view.k >= REGIONS_FROM} hatchId={hatchId} />
          </g>
          <g transform={`translate(${view.x} ${view.y})`}>
            <Marks
              geometry={geometry}
              marks={marks}
              k={view.k}
              selected={selected}
              tabStop={tabStop}
              onSelect={onSelect}
              onPoint={setPointed}
              onStop={setStop}
              onReach={bringIntoView}
            />
          </g>
        </svg>
        {active && inView(view, active.at, size, 0) && (
          <Callout mark={active} at={toScreen(view, active.at)} width={size.w} />
        )}
      </div>
      <div className="absolute top-2 right-2 flex flex-col gap-1">
        <MapButton label="Zoom in" onClick={zoomIn}>
          <Plus aria-hidden className="size-4" />
        </MapButton>
        <MapButton label="Zoom out" onClick={zoomOut}>
          <Minus aria-hidden className="size-4" />
        </MapButton>
        <MapButton label="Fit to events" onClick={showAll}>
          <Maximize aria-hidden className="size-4" />
        </MapButton>
      </div>
      {outside > 0 && (
        <Btn variant="ghost" size="sm" className="absolute top-2 left-2 bg-card" onClick={showAll}>
          {eventsText(outside)} outside this view
        </Btn>
      )}
      {hint && (
        <p className="pointer-events-none absolute inset-x-0 bottom-9 mx-auto w-fit rounded-md bg-foreground px-2.5 py-1 text-xs text-background">
          {HINTS[hint]}
        </p>
      )}
      <p className="absolute right-0 bottom-0 max-w-full rounded-tl-md bg-card/85 px-1.5 py-0.5 text-[10px] leading-4 text-muted-foreground [&>a]:underline-offset-2 [&>a:hover]:underline">
        Places:{" "}
        <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">
          GeoNames
        </a>{" "}
        (
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
          CC BY 4.0
        </a>
        ) · Outlines:{" "}
        <a href="https://www.naturalearthdata.com/" target="_blank" rel="noreferrer">
          Natural Earth
        </a>
      </p>
    </>
  );
}

function MapButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Btn
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="size-8 bg-card pointer-coarse:size-10"
    >
      {children}
    </Btn>
  );
}

/** The outlines. Drawn once: moving the map moves the group around them. */
const Land = memo(function Land({
  geometry,
  regions,
  hatchId,
}: {
  geometry: MapGeometry;
  regions: boolean;
  hatchId: string;
}) {
  const line = { vectorEffect: "non-scaling-stroke", strokeLinejoin: "round" } as const;
  const land = "fill-card dark:fill-secondary";
  return (
    <>
      <path
        d={geometry.land}
        className={cn(land, "stroke-input")}
        fillRule="evenodd"
        strokeWidth={1.1}
        {...line}
      />
      <path d={geometry.disputed} className={land} />
      {regions && (
        <path
          d={geometry.regionLines}
          fill="none"
          className="stroke-input/40"
          strokeWidth={0.6}
          {...line}
        />
      )}
      <path
        d={geometry.disputed}
        fill={`url(#${hatchId})`}
        className="stroke-input"
        strokeWidth={0.8}
        {...line}
      />
    </>
  );
});

const Marks = memo(function Marks({
  geometry,
  marks,
  k,
  selected,
  tabStop,
  onSelect,
  onPoint,
  onStop,
  onReach,
}: {
  geometry: MapGeometry;
  marks: readonly MapMark[];
  k: number;
  selected: string | undefined;
  onSelect: (placeId: string | undefined) => void;
  onPoint: (placeId: string | undefined) => void;
  /** The mark the Tab key leads to. */
  tabStop: string | undefined;
  onStop: (placeId: string) => void;
  /** A mark was reached with the arrow keys. */
  onReach: (mark: MapMark) => void;
}) {
  const { placed, taken } = useMemo(() => layOut(marks, k), [marks, k]);
  const labels = useMemo(() => placeLabels(geometry, k, taken), [geometry, k, taken]);
  const dots = useMemo(() => cityDots(k), [k]);
  const elements = useRef(new Map<string, SVGGElement>());
  const step = useCallback(
    (e: KeyboardEvent, id: string) => {
      const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onSelect(id);
      } else if (by) {
        e.preventDefault();
        const at = marks.findIndex((m) => m.id === id);
        const next = marks[(at + by + marks.length) % marks.length]!;
        // The browser would scroll the page to a mark that lies outside the map's frame.
        elements.current.get(next.id)?.focus({ preventScroll: true });
        onReach(next);
      }
    },
    [marks, onSelect, onReach],
  );

  /** For every part of a mark that a pointer can hit. */
  const pointer = (id: string) => ({
    onClick: (e: MouseEvent) => {
      e.stopPropagation();
      onSelect(id);
    },
    onPointerEnter: () => onPoint(id),
    onPointerLeave: () => onPoint(undefined),
  });
  const button = ({ mark }: PlacedMark, children: ReactNode) => (
    <g
      key={mark.id}
      ref={(el) => {
        if (el) elements.current.set(mark.id, el);
        else elements.current.delete(mark.id);
      }}
      role="button"
      aria-label={markName(mark)}
      aria-pressed={mark.id === selected}
      tabIndex={mark.id === tabStop ? 0 : -1}
      data-form={mark.form}
      // Its own focus ring is drawn below: an outline follows the box, not the shape.
      className={cn("group/mark cursor-pointer outline-none", KIND_COLOUR[mark.kind])}
      {...pointer(mark.id)}
      onKeyDown={(e) => step(e, mark.id)}
      onFocus={() => {
        onStop(mark.id);
        onPoint(mark.id);
      }}
      onBlur={() => onPoint(undefined)}
    >
      {children}
    </g>
  );
  const ring = "opacity-0 group-focus-visible/mark:opacity-100 group-aria-pressed/mark:opacity-100";
  const areas = useMemo(() => areasOf(placed), [placed]);
  const points = placed.filter((p) => !isArea(p.mark));

  return (
    <>
      {areas.map((p) =>
        button(
          p,
          <>
            {p.mark.form === "outline" ? (
              <path
                d={geometry.regions.get(p.mark.place.region!)!.d}
                transform={`scale(${k})`}
                vectorEffect="non-scaling-stroke"
                fill="currentColor"
                stroke="currentColor"
                className="[fill-opacity:.2] [stroke-width:1.25] group-hover/mark:[fill-opacity:.32] group-focus-visible/mark:[stroke-width:3] group-aria-pressed/mark:[fill-opacity:.32] group-aria-pressed/mark:[stroke-width:3]"
              />
            ) : (
              <circle
                cx={p.x}
                cy={p.y}
                r={p.r}
                fill="currentColor"
                stroke="currentColor"
                strokeDasharray="5 4"
                className="[fill-opacity:.18] [stroke-width:1.25] group-hover/mark:[fill-opacity:.3] group-focus-visible/mark:[stroke-width:3] group-aria-pressed/mark:[fill-opacity:.3] group-aria-pressed/mark:[stroke-width:3]"
              />
            )}
          </>,
        ),
      )}
      <g aria-hidden className="pointer-events-none">
        {dots.map((d) => (
          <circle key={d.name} cx={d.x} cy={d.y} r={1.75} className="fill-muted-foreground" />
        ))}
        {labels.map((l) => (
          <text
            key={l.key}
            x={l.x}
            y={l.y}
            textAnchor={l.anchor}
            dominantBaseline="central"
            className={cn(
              "stroke-card [paint-order:stroke] [stroke-linejoin:round] [stroke-width:3px] dark:stroke-secondary",
              l.type === "country"
                ? "fill-muted-foreground text-[13px] font-semibold"
                : l.type === "region"
                  ? "fill-muted-foreground text-[11px] italic"
                  : "fill-foreground/85 text-[11px]",
            )}
          >
            {l.text}
          </text>
        ))}
        {/* An area's kind and count, as a tag: a pin would claim a spot nobody stated. It lies over
            every area, and a click on it is a click on its own. */}
        {areas.map(
          ({ mark, tag }) =>
            tag && (
              <g
                key={mark.id}
                data-tag={mark.id}
                transform={`translate(${tag.x} ${tag.y})`}
                className={cn("pointer-events-auto cursor-pointer", KIND_COLOUR[mark.kind])}
                {...pointer(mark.id)}
              >
                <rect
                  x={-tag.w / 2}
                  y={-9}
                  width={tag.w}
                  height={18}
                  rx={4}
                  className="fill-card"
                  stroke="currentColor"
                  strokeWidth={1}
                />
                <g transform={`translate(${-tag.w / 2 + 10} 0)`}>
                  <KindShape kind={mark.kind} r={4} />
                </g>
                <text
                  x={-tag.w / 2 + 18}
                  dominantBaseline="central"
                  className="fill-foreground text-[11px] font-semibold"
                >
                  {mark.incidents.length}
                </text>
              </g>
            ),
        )}
        {points
          .filter((p) => p.mark.form === "near")
          .map((p) => (
            <circle
              key={p.mark.id}
              cx={p.x}
              cy={p.y}
              r={Math.max(p.mark.radius * k, p.r + 5)}
              fill="currentColor"
              className={cn("[fill-opacity:.22]", KIND_COLOUR[p.mark.kind])}
            />
          ))}
        {/* Room for a finger around each mark. Under all of them: a dot that shows can be hit. */}
        {points.map((p) => (
          <circle
            key={p.mark.id}
            cx={p.x}
            cy={p.y}
            r={13}
            fill="transparent"
            className="pointer-events-auto cursor-pointer pointer-coarse:[r:18px]"
            {...pointer(p.mark.id)}
          />
        ))}
      </g>
      {/* The smallest last, so a large mark never hides one. */}
      {points.map((p) =>
        button(
          p,
          <g transform={`translate(${p.x} ${p.y})`}>
            <circle
              r={p.r + 5}
              fill="none"
              className={cn("stroke-foreground", ring)}
              strokeWidth={2}
            />
            <g
              className="stroke-card dark:stroke-background [paint-order:stroke]"
              strokeWidth={2.5}
            >
              <KindShape kind={p.mark.kind} r={p.r} />
            </g>
            {p.mark.incidents.length > 1 && (
              <text
                x={p.r + 2}
                y={-p.r + 1}
                className="fill-foreground stroke-card text-[11px] font-semibold [paint-order:stroke] [stroke-width:3px] dark:stroke-background"
              >
                {p.mark.incidents.length}
              </text>
            )}
          </g>,
        ),
      )}
    </>
  );
});

/** The place, what happened there and when, over the mark pointed at or chosen. */
function Callout({
  mark,
  at: [x, y],
  width,
}: {
  mark: MapMark;
  at: readonly [number, number];
  width: number;
}) {
  const below = y < 90;
  const half = Math.min(120, width / 2 - 8);
  const newest = mark.incidents[0]!;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute z-10 w-max rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
      style={{
        left: Math.min(width - half - 8, Math.max(half + 8, x)),
        top: below ? y + 16 : y - 16,
        maxWidth: 2 * half,
        transform: `translate(-50%, ${below ? "0" : "-100%"})`,
      }}
    >
      <p className="font-semibold">{placeWords(mark.place)}</p>
      <p className="text-muted-foreground">
        {kindCounts(mark.incidents)}
        {mark.incidents.length === 1 ? `, ${incidentDateText(newest)}` : ""}
      </p>
    </div>
  );
}
