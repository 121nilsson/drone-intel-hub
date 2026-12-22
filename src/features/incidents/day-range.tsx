import * as Slider from "@radix-ui/react-slider";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { dayText, eventsText } from "@/shared/ui/event-labels";
import { Btn } from "@/shared/ui/primitives";
import type { DayRange as Range } from "./filter";

/**
 * Incidents per day, and two handles that narrow the page to some of the days. A handle stands on
 * the edge between two days, so one day can be chosen. The slider insets its handles by half their
 * width; the bars are inset the same, so an edge falls between two bars.
 */
export function DayRange({
  days,
  counts,
  unread,
  range,
  onChange,
}: {
  days: readonly string[];
  counts: readonly number[];
  /** Days that are empty because nobody looked: their posts were not read for events. */
  unread: ReadonlySet<string>;
  /** Undefined: the whole period. */
  range: Range | undefined;
  onChange: (range: Range | undefined) => void;
}) {
  const last = days.length - 1;
  const [start, end] = range ?? [0, last];
  // The page follows when a handle is let go; the bars and the dates follow while it moves.
  const [moving, setMoving] = useState<Range>();
  useEffect(() => setMoving(undefined), [start, end, last]);
  const [from, to] = moving ?? [start, end];
  const most = Math.max(...counts, 1);
  const shown = counts.slice(from, to + 1).reduce((a, b) => a + b, 0);
  const set = (a: number, b: number) => onChange(a === 0 && b === last ? undefined : [a, b]);
  const text =
    from === to ? dayText(days[from]!) : `${dayText(days[from]!)} to ${dayText(days[to]!)}`;
  return (
    <div role="group" aria-label="Days shown" className="min-w-0">
      <div aria-hidden className="flex h-12 items-end px-2">
        {counts.map((n, i) => (
          <div
            key={days[i]}
            title={`${dayText(days[i]!)}: ${eventsText(n)}${unread.has(days[i]!) ? ", posts not read for events" : ""}`}
            className={cn(
              "flex h-full min-w-0 flex-1 cursor-pointer items-end px-px",
              unread.has(days[i]!) && "bg-input/20",
            )}
            // A shortcut for the mouse; the handles reach the same with the keyboard.
            onClick={() => set(i, i)}
          >
            <div
              className={cn(
                "w-full rounded-t-[2px]",
                i >= from && i <= to ? "bg-primary" : "bg-input/45",
              )}
              style={{ height: n ? `${Math.max((n / most) * 100, 6)}%` : "1px" }}
            />
          </div>
        ))}
      </div>
      <Slider.Root
        className="relative flex h-5 w-full touch-none items-center select-none"
        min={0}
        max={days.length}
        step={1}
        minStepsBetweenThumbs={1}
        value={[from, to + 1]}
        onValueChange={([a, b]) => setMoving([a!, b! - 1])}
        onValueCommit={([a, b]) => {
          if (a === start && b === end + 1) setMoving(undefined);
          else set(a!, b! - 1);
        }}
      >
        <Slider.Track className="relative h-1 grow rounded-full bg-input/45">
          <Slider.Range className="absolute h-full rounded-full bg-primary" />
        </Slider.Track>
        <Slider.Thumb
          aria-label="First day"
          aria-valuetext={dayText(days[from]!)}
          className="block size-4 cursor-ew-resize rounded-full border-2 border-primary bg-card pointer-coarse:size-5"
        />
        <Slider.Thumb
          aria-label="Last day"
          aria-valuetext={dayText(days[to]!)}
          className="block size-4 cursor-ew-resize rounded-full border-2 border-primary bg-card pointer-coarse:size-5"
        />
      </Slider.Root>
      <p className="flex min-h-6 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <span>
          {text}: <span className="text-foreground">{eventsText(shown)}</span>
        </span>
        {range && (
          <Btn variant="link" size="sm" onClick={() => onChange(undefined)}>
            Show all days
          </Btn>
        )}
        {unread.size > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-3 w-2 bg-input/20" />
            {unread.size === 1 ? "1 grey day" : `${unread.size} grey days`}: posts not read for
            events
          </span>
        )}
      </p>
    </div>
  );
}
