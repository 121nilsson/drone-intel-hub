import type { MonitoredSource } from "@/entities/source/types";
import { CountryFlag } from "@/shared/ui/country-badge";
import { pct } from "@/shared/ui/format";
import { Tag } from "@/shared/ui/primitives";
import { TimeAgo } from "@/shared/ui/time-ago";
import { MIN_SHARE_POSTS, type SourceFacts } from "./source-facts";
import { STATUS_LABEL, type Standing } from "./source-status";
import { speaksForText } from "./source-text";
import { relevantOf, type Counts } from "./sources-yield";

/** How a source's facts read, the same in the table and in its sheet. */

const TONE = {
  broken: "danger",
  active: "success",
  silent: "warning",
  disabled: "muted",
  new: "info",
  unknown: "muted",
} as const;

export function StatusTag({ standing, counting }: { standing: Standing; counting: boolean }) {
  const { status } = standing;
  return (
    <Tag tone={TONE[status]}>
      {status === "unknown" && counting ? "Counting…" : STATUS_LABEL[status]}
    </Tag>
  );
}

export function SpeaksFor({ s }: { s: MonitoredSource }) {
  if (!s.alignment) return <span className="text-warning">not set</span>;
  return (
    <span className="inline-flex items-center gap-1.5">
      {s.alignment !== "independent" && <CountryFlag code={s.alignment} />}
      {speaksForText(s.alignment)}
    </span>
  );
}

const Waiting = () => <span className="text-muted-foreground">…</span>;

export function LastPost({ f, counts }: { f: SourceFacts; counts: Counts | null }) {
  if (!counts) return <Waiting />;
  if (f.y?.lastAt) return <TimeAgo iso={f.y.lastAt} />;
  return (
    <span className="text-muted-foreground">
      {counts.basis === "archive" ? "never" : "none loaded"}
    </span>
  );
}

export function PerWeek({ f, counts }: { f: SourceFacts; counts: Counts | null }) {
  if (!counts) return <Waiting />;
  if (f.perWeek === undefined) return <span className="text-muted-foreground">not known</span>;
  const n = f.perWeek;
  return <>{n === 0 || n >= 10 ? Math.round(n) : n.toFixed(1)}</>;
}

/** Muted where the outlet has too few posts for a weight of its own. */
export function Weight({ f: { weight } }: { f: SourceFacts }) {
  if (!weight) return <Waiting />;
  return (
    <span
      className={weight.thin ? "text-muted-foreground" : undefined}
      title={weight.thin ? "Too few recent posts to weigh" : undefined}
    >
      {weight.value.toFixed(2)}
    </span>
  );
}

/** The share that is about drones, or the counts themselves where they are few. */
export function Relevant({ f }: { f: SourceFacts }) {
  if (!f.y) return <Waiting />;
  const { relevant, decided } = relevantOf(f.y);
  if (!decided) return <span className="text-muted-foreground">no posts</span>;
  const share = decided < MIN_SHARE_POSTS ? `${relevant} of ${decided}` : pct(relevant / decided);
  return (
    <span title={`${relevant} of ${decided} posts`} className="inline-flex items-center gap-1.5">
      {f.noSignal && (
        <Tag tone="danger" title="Posts are collected but none turn out to be drone-related">
          no signal
        </Tag>
      )}
      {share}
    </span>
  );
}
