import { toast } from "sonner";
import type { Measure } from "@/entities/drone/measure-summary";
import type { SemanticGroup } from "@/entities/drone/spec-key-healing";
import { Btn, Panel, Tag } from "@/shared/ui/primitives";

/** Keys whose own words speak against the measure they are filed under, above everything else. */
export function DoubtfulKeys({
  rows,
  onShow,
}: {
  rows: readonly Measure[];
  /** The key, and the measure whose keys to open. */
  onShow: (key: string, semantic: string) => void;
}) {
  const doubtful = rows.flatMap((m) =>
    m.keys.flatMap((k) => (k.doubt ? [{ ...k, doubt: k.doubt, m }] : [])),
  );
  if (!doubtful.length) return null;
  return (
    <Panel title={`Keys that may be filed wrong (${doubtful.length})`}>
      <p className="mb-2 text-xs text-muted-foreground">
        Marked by a rule that compares the words of the key with the measure. It changes nothing:
        the figures still count under the measure until the key is dropped or its mapping undone.
      </p>
      <ul className="divide-y divide-border">
        {doubtful.map((k) => (
          <li
            key={`${k.m.semantic}|${k.key}`}
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2"
          >
            <div className="min-w-0 text-sm">
              <span className="font-mono text-xs">{k.key}</span> filed under{" "}
              <span className="font-mono text-xs">{k.m.semantic}</span>
              <p className="text-xs text-muted-foreground">
                {k.doubt} · {k.systems} system{k.systems === 1 ? "" : "s"}
              </p>
            </div>
            <Btn size="sm" variant="ghost" onClick={() => onShow(k.key, k.m.semantic)}>
              Show in table
            </Btn>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function SharedMeasures({
  groups,
  onUndo,
}: {
  groups: readonly SemanticGroup[];
  onUndo: (key: string) => { restored: number };
}) {
  if (!groups.length) return null;
  const undo = (key: string) => {
    const { restored } = onUndo(key);
    toast("Mapping taken back", {
      description: `${key} stands on its own again in ${restored} entr${restored === 1 ? "y" : "ies"}`,
    });
  };
  return (
    <Panel title={`${groups.length} measurements with more than one key`}>
      <p className="mb-2 text-xs text-muted-foreground">
        Keys that mean the same measurement are read as one when values are compared. A key the
        system mapped itself carries a tag; each mapping is in the decision ledger. Undo takes a
        mapping back and keeps the system from mapping that key again.
      </p>
      <ul className="space-y-1.5">
        {groups.map((g) => (
          <li key={g.semantic} className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="w-44 shrink-0 font-mono font-medium">{g.semantic}</span>
            {g.keys.map((k) => (
              <span key={k.key} className="inline-flex items-center gap-0.5">
                <Tag
                  tone={k.auto ? "success" : "default"}
                  title={`${k.claims} claims on ${k.rows} entries${k.auto ? " · mapped by the system" : ""}${k.scope ? ` · scope: ${k.scope}` : ""}`}
                >
                  {k.key}
                  {k.scope ? ` [${k.scope}]` : ""} · {k.claims}
                </Tag>
                {k.auto && (
                  <Btn
                    size="sm"
                    variant="quiet"
                    title="Take the system's mapping back; the key will not be mapped again"
                    onClick={() => undo(k.key)}
                  >
                    undo
                  </Btn>
                )}
              </span>
            ))}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
