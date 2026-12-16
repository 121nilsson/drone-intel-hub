import { signals, type Signal, type FleetRow } from "@/entities/ops/ai-performance";
import { Tag } from "@/shared/ui/primitives";
const tones = {
  Healthy: "success",
  Free: "info",
  Warning: "warning",
  Throttled: "accent",
  Exhausted: "danger",
  Cooldown: "accent",
  Paused: "danger",
  Estimated: "default",
  "No key": "muted",
  Uncapped: "default",
} as const;
function Badge({ label }: { label: Signal }) {
  return <Tag tone={tones[label]}>{label}</Tag>;
}

export function StatusBadges({ row }: { row: FleetRow }) {
  return (
    <span className="flex flex-wrap gap-1">
      {signals(row).map((s) => (
        <Badge key={s} label={s} />
      ))}
    </span>
  );
}
