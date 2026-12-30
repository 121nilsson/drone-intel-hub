import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { duplicateReadOf } from "@/entities/drone/duplicate-jury";
import type { NameOf } from "@/entities/drone/types";
import type {
  DuplicateGroupStanding,
  DuplicatePairStanding,
} from "@/entities/drone/duplicate-standing";
import { useServices, useSystemNames } from "@/shared/infra/use-services";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { Select } from "@/shared/ui/fields";
import { Btn, Panel } from "@/shared/ui/primitives";

const pairLabel = (p: DuplicatePairStanding, nameOf: NameOf) => `${nameOf(p.a)} and ${nameOf(p.b)}`;

/** What the duplicate jury last did with an undecided pair, in a clause. */
function juryNote(p: DuplicatePairStanding): string {
  const read = duplicateReadOf(p.a, p.b);
  if (!read) return " Not read by the duplicate jury yet.";
  const said = Object.values(read.answers);
  return ` The duplicate jury read it on ${read.at.slice(0, 10)}${said.length ? ` (${said.join(" / ")})` : ""}: ${read.outcome.replace("_", " ")}.`;
}

/** The system's own "two systems" mark on a pair kept apart: who decided and what they quoted. */
function markNote(p: DuplicatePairStanding) {
  const ids = (d: DuplicatePairStanding["a"]) => d.viewOf ?? [d.id];
  const mark = [...(p.a.distinctAuto ?? []), ...(p.b.distinctAuto ?? [])].find(
    (m) => ids(p.a).includes(m.with) || ids(p.b).includes(m.with),
  );
  if (!mark) return null;
  return (
    <span className="block text-muted-foreground">
      Marked as two systems by {mark.by === "identity:duplicate-jury" ? "two readers" : mark.by}
      {mark.readers?.length ? ` (${mark.readers.join(", ")})` : ""} on {mark.at.slice(0, 10)}
      {mark.quotes?.map((q) => (
        <q key={q.postId + q.passage} className="block pl-3 italic">
          {q.passage}
        </q>
      ))}
    </span>
  );
}

/**
 * Possible duplicates and their merge controls. It sits in the results column, opened from the
 * banner above the list: a merge is a decision about the catalog, not a filter on it, and inside
 * the filter sidebar it was out of reach on a phone. Each open group says what the system will do
 * with each pair; the pairs it has answered are listed under "Kept apart" with their reason.
 */
export function DuplicatesPanel({
  open,
  keptApart,
}: {
  open: readonly DuplicateGroupStanding[];
  keptApart: readonly DuplicatePairStanding[];
}) {
  const svc = useServices();
  const names = useSystemNames();
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState<string | null>(null);
  const [merging, setMerging] = useState(false);
  const [apartOpen, setApartOpen] = useState(false);
  return (
    <Panel title={`Possible duplicates (${open.length})`} contentClassName="p-0">
      <ul className="divide-y divide-border">
        {open.map(({ group: dup, pairs }) => {
          const target = targets[dup.key] || dup.ids[0] || "";
          const merge = async (start = 0) => {
            const toMerge = dup.ids.filter((x) => x !== target);
            let i = start;
            setMerging(true);
            try {
              for (; i < toMerge.length; i++) {
                if (!(await svc.catalog.merge(target, toMerge[i]!)))
                  throw new Error("A selected system is no longer available.");
              }
              setConfirming(null);
              setTargets(({ [dup.key]: _, ...rest }) => rest);
              toast("Duplicate systems merged", {
                action: {
                  label: "Undo",
                  onClick: () =>
                    void Promise.all(toMerge.map((id) => svc.catalog.unmerge(id))).catch(
                      (error: unknown) =>
                        toast.error(error instanceof Error ? error.message : "Undo failed."),
                    ),
                },
              });
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : "The merge could not be confirmed.",
                {
                  action: { label: "Retry", onClick: () => void merge(i) },
                },
              );
            } finally {
              setMerging(false);
            }
          };
          return (
            <li key={dup.key} className="grid min-w-0 gap-3 p-4 md:grid-cols-[minmax(0,1fr)_18rem]">
              <div className="min-w-0 text-sm">
                <p className="font-semibold">{names.of(dup.drones[0]!)}</p>
                <p className="text-xs text-muted-foreground">{dup.reasons.join("; ")}</p>
                <ul className="mt-1 space-y-0.5 text-xs">
                  {pairs.map((p) => (
                    <li key={`${p.a.id}|${p.b.id}`}>
                      <span className="font-medium">{pairLabel(p, names.text)}: </span>
                      {p.standing === "merge_ready"
                        ? `will be merged by the next identity run: ${p.reason}`
                        : `undecided: ${p.reason}.${juryNote(p)}`}
                    </li>
                  ))}
                </ul>
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                  {dup.drones.map((d) => (
                    <Link
                      key={d.id}
                      to="/systems/$id"
                      params={{ id: d.id }}
                      className="font-mono text-2xs text-primary hover:underline"
                    >
                      {d.id}
                    </Link>
                  ))}
                </div>
              </div>
              <div className="min-w-0 space-y-1.5">
                <Select
                  size="sm"
                  value={target}
                  onChange={(e) => setTargets((prev) => ({ ...prev, [dup.key]: e.target.value }))}
                  className="w-full"
                  aria-label={`System to keep for ${names.of(dup.drones[0]!)}`}
                >
                  {dup.drones.map((d) => (
                    <option key={d.id} value={d.id}>
                      Keep: {names.of(d)} ({d.id})
                    </option>
                  ))}
                </Select>
                {confirming === dup.key ? (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-muted-foreground">
                      Merge {dup.ids.length - 1} into {target}?
                    </span>
                    <Btn size="sm" disabled={merging} onClick={() => void merge()}>
                      Confirm
                    </Btn>
                    <Btn size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                      Cancel
                    </Btn>
                  </div>
                ) : (
                  <Btn
                    size="sm"
                    variant="ghost"
                    className="w-full justify-center"
                    disabled={!target || dup.ids.length < 2}
                    onClick={() => setConfirming(dup.key)}
                  >
                    Merge {dup.ids.length - 1} into kept
                  </Btn>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {keptApart.length > 0 && (
        <div className="border-t border-border p-4">
          <DisclosureRow
            as="div"
            size="sm"
            title="Kept apart"
            count={`${keptApart.length} pair${keptApart.length === 1 ? "" : "s"}`}
            open={apartOpen}
            onToggle={() => setApartOpen((o) => !o)}
          >
            <ul className="space-y-1 text-xs">
              {keptApart.map((p) => (
                <li key={`${p.a.id}|${p.b.id}`}>
                  <span className="font-medium">{pairLabel(p, names.text)}: </span>
                  <span className="text-muted-foreground">{p.reason}</span>
                  {markNote(p)}
                </li>
              ))}
            </ul>
          </DisclosureRow>
        </div>
      )}
    </Panel>
  );
}
