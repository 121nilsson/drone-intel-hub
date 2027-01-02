import { useState } from "react";
import { toast } from "sonner";
import type { MeasureKey } from "@/entities/drone/measure-summary";
import type { DroppedSpecs, SpecKeyChange, SpecKeyClaims } from "@/shared/contracts/catalog";
import { useServices } from "@/shared/infra/use-services";
import { Input } from "@/shared/ui/fields";
import { Btn, Tag } from "@/shared/ui/primitives";
import { whileOpen } from "./keep-open";

const entriesText = (n: number) => `${n} entr${n === 1 ? "y" : "ies"}`;
const systemsText = (n: number) => `${n} system${n === 1 ? "" : "s"}`;
const claimsText = ({ claims, reviewed }: SpecKeyClaims) =>
  `${claims} claim${claims === 1 ? "" : "s"}${
    reviewed ? `, ${reviewed} of them reviewed by an analyst,` : ""
  }`;

/** A message with a button that stays until it is used or closed: nothing else holds what went. */
const staying = (label: string, onClick: () => void) => ({
  duration: Infinity,
  closeButton: true,
  action: { label, onClick },
});

/**
 * Runs a change of a key over the catalogue and tells how it went. In a message and not in the row:
 * a dropped key's row is gone at once, and the message outlives the page. `again` is offered when
 * not every entry was saved.
 */
async function told<T extends SpecKeyChange>(
  key: string,
  change: () => Promise<T>,
  done: (result: T) => { title: string; description?: string; undo?: () => void },
  again?: () => void,
) {
  const id = toast.loading("Saving… Keep this page open", { description: key });
  const retry = again && staying("Try again", again);
  try {
    const result = await whileOpen(async () => {
      // The page works out every attribute again as soon as it changes; the message is drawn first.
      await new Promise((resolve) => setTimeout(resolve, 50));
      return change();
    });
    const { changed, failed } = result;
    const { title, description = key, undo } = done(result);
    const back = undo && staying("Undo", undo);
    if (failed)
      toast.error(`${title} on ${changed} of ${entriesText(changed + failed)}`, {
        id,
        description: `${key}: ${failed} could not be saved. Do it again to finish.`,
        ...(back ?? retry),
      });
    else toast(title, { id, description, ...back });
  } catch (e) {
    toast.error(`${key} could not be changed`, {
      id,
      description: e instanceof Error ? e.message : String(e),
      ...retry,
    });
  }
}

const ORIGIN_TITLE: Record<string, string> = {
  seed: "Seeded from the reference catalog",
  ai: "Discovered by the extractor",
};

/**
 * The keys filed under one measure. A key can stand for another measure on other systems, so what
 * a rename or a drop reaches is said where it is more than what the row shows.
 */
export function MeasureKeys({ keys }: { keys: readonly MeasureKey[] }) {
  const { catalog } = useServices();
  const [editing, setEditing] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  // Drop rewrites every system carrying the key, so it is a two-step action per key.
  const [dropping, setDropping] = useState<({ key: string } & SpecKeyClaims) | null>(null);
  /** A key is being rewritten: hundreds of entries take some seconds to store. */
  const [busy, setBusy] = useState(false);

  const rename = (key: string) => {
    const next = label.trim();
    if (!next || busy) return;
    setEditing(null);
    setBusy(true);
    void told(
      key,
      () => catalog.renameSpecKey(key, next),
      () => ({ title: "Attribute renamed", description: `${key} → ${next}` }),
    ).finally(() => setBusy(false));
  };
  const restore = (key: string, dropped: DroppedSpecs) =>
    void told(
      key,
      () => catalog.restoreSpecKey(dropped),
      ({ changed, failed }) => {
        const left = dropped.size - changed - failed;
        return {
          title: "Attribute put back",
          description: `${key} on ${entriesText(changed)}${
            left ? `. ${left} left as now: they have it, or are gone` : ""
          }`,
        };
      },
      () => restore(key, dropped),
    );
  const drop = (key: string) => {
    setDropping(null);
    setBusy(true);
    void told(
      key,
      () => catalog.dropSpecKey(key),
      ({ dropped }) => ({ title: "Attribute dropped", undo: () => restore(key, dropped) }),
    ).finally(() => setBusy(false));
  };
  const undo = (key: string) => {
    const { restored } = catalog.withdrawSpecKey(key);
    toast("Mapping taken back", {
      description: `${key} stands on its own again in ${entriesText(restored)}`,
    });
  };

  const actions = (k: MeasureKey) => {
    if (editing === k.key)
      return (
        <>
          <Btn size="sm" variant="quiet" onClick={() => setEditing(null)}>
            Cancel
          </Btn>
          <Btn size="sm" disabled={!label.trim() || busy} onClick={() => rename(k.key)}>
            Save
          </Btn>
        </>
      );
    if (dropping?.key === k.key)
      return (
        <>
          <span className="text-xs text-muted-foreground">
            Take it and its {claimsText(dropping)} from {systemsText(k.everywhere)}? It can be
            undone from the message that follows, until you close it or reload the page.
          </span>
          <Btn size="sm" variant="danger" disabled={busy} onClick={() => drop(k.key)}>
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
            onClick={() => setDropping({ key: k.key, ...catalog.specKeyClaims(k.key) })}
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
