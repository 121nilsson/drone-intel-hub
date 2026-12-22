import type { MonitoredSource, SourceKind } from "@/entities/source/types";
import { SOURCE_KINDS } from "@/entities/source/types";
import { Select } from "@/shared/ui/fields";
import { useServices } from "@/shared/infra/use-services";
import { cn } from "@/lib/utils";

/** Countries the seed speaks for plus the usual neighbours; a stored value outside is kept as is. */
const ALIGNMENTS = ["UA", "RU", "US", "GB", "DE", "FR", "PL", "TR", "EE", "IL", "IR", "CN", "BY"];

/**
 * An analyst sets or clears who is speaking. Any edit marks the source `profileBy: "analyst"`, so
 * the seed never fills a field the analyst cleared (seedProfileFor).
 */
export function SourceProfileFields({
  s,
  className,
}: {
  s: MonitoredSource;
  className?: string | undefined;
}) {
  const svc = useServices();
  const set = (patch: Partial<Pick<MonitoredSource, "kind" | "alignment">>) =>
    svc.sources.update(s.id, { ...patch, profileBy: "analyst" });
  const alignments =
    s.alignment && s.alignment !== "independent" && !ALIGNMENTS.includes(s.alignment)
      ? [...ALIGNMENTS, s.alignment]
      : ALIGNMENTS;
  return (
    <div
      className={cn(
        "mt-1 flex flex-wrap items-center gap-2 font-mono text-2xs text-muted-foreground",
        className,
      )}
    >
      <label className="flex items-center gap-1" title="Who is speaking">
        Kind
        <Select
          size="sm"
          aria-label={`Kind of ${s.name}`}
          value={s.kind ?? ""}
          onChange={(e) => set({ kind: (e.target.value || undefined) as SourceKind | undefined })}
        >
          <option value="">unclassified</option>
          {SOURCE_KINDS.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </Select>
      </label>
      <label
        className="flex items-center gap-1"
        title="The country this source speaks for. Unclassified is unknown, not independent."
      >
        Speaks for
        <Select
          size="sm"
          aria-label={`Alignment of ${s.name}`}
          value={s.alignment ?? ""}
          onChange={(e) => set({ alignment: e.target.value || undefined })}
        >
          <option value="">unclassified</option>
          <option value="independent">independent</option>
          {alignments.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </Select>
      </label>
    </div>
  );
}
