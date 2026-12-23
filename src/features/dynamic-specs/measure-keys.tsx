import { useState } from "react";
import { toast } from "sonner";
import type { MeasureKey } from "@/entities/drone/measure-summary";
import type { Drone } from "@/entities/drone/types";
import { useServices } from "@/shared/infra/use-services";
import { Input } from "@/shared/ui/fields";
import { Btn, Tag } from "@/shared/ui/primitives";

const systemsText = (n: number) => `${n} system${n === 1 ? "" : "s"}`;

const ORIGIN_TITLE: Record<string, string> = {
  seed: "Seeded from the reference catalog",
  ai: "Discovered by the extractor",
};

/**
 * The keys filed under one measure. A key can stand for another measure on other systems, so what
 * a rename or a drop reaches is said where it is more than what the row shows.
 */
export function MeasureKeys({
  keys,
  drones,
}: {
  keys: readonly MeasureKey[];
  drones: readonly Drone[];
}) {
  const { drones: repo, catalog } = useServices();
  const [editing, setEditing] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  // Drop rewrites every system carrying the key, so it is a two-step action per key.
  const [dropping, setDropping] = useState<string | null>(null);

  const rewrite = (key: string, change: (specs: Drone["specs"]) => Drone["specs"]) => {
    const apply = (d: Drone) => ({ ...d, specs: change(d.specs) });
    for (const d of drones) if (d.specs.some((s) => s.key === key)) repo.upsert(apply(d), apply);
  };
  const rename = (key: string) => {
    const next = label.trim();
    if (!next) return;
    rewrite(key, (specs) => specs.map((s) => (s.key === key ? { ...s, label: next } : s)));
    setEditing(null);
    toast("Attribute renamed", { description: `${key} → ${next}` });
  };
  const drop = (key: string) => {
    rewrite(key, (specs) => specs.filter((s) => s.key !== key));
    setDropping(null);
    toast("Attribute dropped", { description: key });
  };
  const undo = (key: string) => {
    const { restored } = catalog.withdrawSpecKey(key);
    toast("Mapping taken back", {
      description: `${key} stands on its own again in ${restored} entr${restored === 1 ? "y" : "ies"}`,
    });
  };

  const actions = (k: MeasureKey) => {
    if (editing === k.key)
      return (
        <>
          <Btn size="sm" variant="quiet" onClick={() => setEditing(null)}>
            Cancel
          </Btn>
          <Btn size="sm" disabled={!label.trim()} onClick={() => rename(k.key)}>
            Save
          </Btn>
        </>
      );
    if (dropping === k.key)
      return (
        <>
          <span className="text-xs text-muted-foreground">
            Drop from {systemsText(k.everywhere)}?
          </span>
          <Btn size="sm" variant="danger" onClick={() => drop(k.key)}>
            Yes
          </Btn>
          <Btn size="sm" variant="ghost" onClick={() => setDropping(null)}>
            No
          </Btn>
        </>
      );
    return (
      <>
        {k.auto && (
          <Btn
            size="sm"
            variant="quiet"
            title="Take the system's mapping back; the key will not be mapped again"
            onClick={() => undo(k.key)}
          >
            Undo mapping
          </Btn>
        )}
        {k.discoveredBy !== "seed" && (
          <Btn
            size="sm"
            variant="quiet"
            className="hover:text-destructive"
            title={`Removes the attribute from ${systemsText(k.everywhere)}`}
            onClick={() => setDropping(k.key)}
          >
            Drop
          </Btn>
        )}
        <Btn
          size="sm"
          variant="ghost"
          onClick={() => {
            setEditing(k.key);
            setLabel(k.label);
          }}
        >
          Rename
        </Btn>
      </>
    );
  };

  return (
    <ul className="divide-y divide-border">
      {keys.map((k) => (
        <li
          key={k.key}
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2"
        >
          <div className="min-w-0 flex-1 basis-56 space-y-0.5">
            {editing === k.key ? (
              <Input
                autoFocus
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") rename(k.key);
                  if (e.key === "Escape") setEditing(null);
                }}
                aria-label={`Display label for ${k.key}`}
                className="px-2 py-1 font-sans"
              />
            ) : (
              <p className="flex flex-wrap items-center gap-1.5 text-sm">
                {k.label}
                <Tag
                  tone={k.discoveredBy === "ai" ? "accent" : "default"}
                  title={ORIGIN_TITLE[k.discoveredBy] ?? "Named by an analyst"}
                >
                  {k.discoveredBy}
                </Tag>
                {k.auto && <Tag tone="success">mapped by the system</Tag>}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              <span className="font-mono">{k.key}</span>
              {k.scope && ` · ${k.scope}`} · {systemsText(k.systems)}
              {k.everywhere > k.systems &&
                ` here, ${k.everywhere - k.systems} more under other measures`}
            </p>
            {k.doubt && <p className="text-xs text-warning">May be filed wrong: {k.doubt}.</p>}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">{actions(k)}</div>
        </li>
      ))}
    </ul>
  );
}
