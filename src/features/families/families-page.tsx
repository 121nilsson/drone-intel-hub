import { useEffect, useMemo, useState } from "react";
import { FAMILY_WORK, familyProposals } from "@/entities/drone/family-audit";
import { familyTrees, type FamilyNode, type FamilyTree } from "@/entities/drone/family-tree";
import type { NameOf } from "@/entities/drone/types";
import { systemNodeId } from "@/entities/link-graph/address";
import type { VariantSupport } from "@/shared/contracts/variant-support";
import { fetchVariantSupport } from "@/shared/infra/identity/variant-support.functions";
import { useAttached, useDrones, useServices, useSystemNames } from "@/shared/infra/use-services";
import { DisclosureRow } from "@/shared/ui/disclosure-row";
import { SearchInput } from "@/shared/ui/fields";
import { FilterChip } from "@/shared/ui/filters";
import { ExploreLink, SystemChip } from "@/shared/ui/links";
import {
  Btn,
  EmptyNote,
  EmptyState,
  ListRow,
  Loading,
  PageFigures,
  PageTitle,
  Panel,
  Tag,
} from "@/shared/ui/primitives";
import { Original, VariantList, type NodeActions } from "./family-tree-view";
import { useAct } from "./use-act";

/**
 * The catalogue's families as trees, with the variants the names suggest in the place they would
 * take. Each kind of suggestion is worked by an identity loop on the reports (family-audit.ts); the
 * buttons are the analyst's override, and one turned down is recorded, so it is not made again.
 */

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The trees shown open from the start; the rest say what they hold on their own line. */
const OPEN_FIRST = 5;

/** How far each suggestion has come. Empty until the server has counted, or where it cannot. */
function useVariantSupport(wanted: boolean) {
  const [rows, setRows] = useState<readonly VariantSupport[]>([]);
  useEffect(() => {
    if (!wanted) return;
    let stop = false;
    fetchVariantSupport()
      .then((found) => {
        if (!stop && found) setRows(found);
      })
      .catch((e) => console.error("[families] support for suggestions unavailable", e));
    return () => {
      stop = true;
    };
  }, [wanted]);
  return useMemo(() => {
    const byPair = new Map(rows.map((r) => [`${r.childId} ${r.parentId}`, r]));
    return (childId: string, parentId: string) => byPair.get(`${childId} ${parentId}`);
  }, [rows]);
}

const namesOf = (n: FamilyNode, nameOf: NameOf): string[] => [
  nameOf(n.drone),
  n.drone.name,
  n.drone.cyrillic ?? "",
  ...n.drone.aliases,
  ...n.children.flatMap((c) => namesOf(c, nameOf)),
];

const classings = (n: FamilyNode): FamilyNode[] => [
  ...(n.classing ? [n] : []),
  ...n.children.flatMap(classings),
];

/** "4 variants · 3 with a confirmed figure · 1 suggested". */
function summary(t: FamilyTree): string {
  return [
    ...(t.variants
      ? [plural(t.variants, "variant"), `${t.confirmed} with a confirmed figure`]
      : ["no variant linked"]),
    ...(t.suggested ? [`${t.suggested} suggested`] : []),
  ].join(" · ");
}

export function FamiliesPage() {
  const { catalog } = useServices();
  const attached = useAttached();
  const drones = useDrones();
  const { busy, act } = useAct();
  const names = useSystemNames();
  const [q, setQ] = useState("");
  const [onlySuggested, setOnlySuggested] = useState(false);
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const proposals = useMemo(() => familyProposals(drones, names.text), [drones, names]);
  const trees = useMemo(() => familyTrees(drones, proposals, names.of), [drones, proposals, names]);
  const byId = useMemo(() => new Map(drones.map((d) => [d.id, d])), [drones]);
  const suggested = trees.reduce((n, t) => n + t.suggested, 0);
  const supportOf = useVariantSupport(attached && suggested > 0);
  const needle = q.trim().toLowerCase();
  const shown = trees.filter(
    (t) =>
      (!onlySuggested || t.suggested > 0) &&
      (!needle || namesOf(t.root, names.of).some((n) => n.toLowerCase().includes(needle))),
  );
  const openFirst = new Set(shown.slice(0, needle ? shown.length : OPEN_FIRST).map(idOf));
  const merges = proposals.filter((p) => p.kind === "merge");
  const chip = (id: string) => <SystemChip id={id} name={byId.get(id)?.name ?? id} />;
  const actions: NodeActions = {
    busy,
    link: (child, parent) =>
      void act(() => catalog.linkSystems(child, parent, "variant_of"), "Linked as a variant"),
    decline: (child, parent) =>
      void act(() => catalog.declineRelation(child, parent, "variant_of"), "Turned down"),
  };
  const flip = (id: string) =>
    setFlipped((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  if (!attached) return <Loading label="Loading families…" />;
  return (
    <div className="space-y-6">
      <PageTitle
        subtitle="Each family with its variants, and the variants their names suggest."
        aside={
          trees.length > 0 && (
            <PageFigures
              items={[
                { label: "Families", value: trees.length },
                { label: "Variants", value: trees.reduce((n, t) => n + t.variants, 0) },
                { label: "Suggested", value: suggested },
              ]}
            />
          )
        }
      >
        Families
      </PageTitle>
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          label="Search families"
          value={q}
          onChange={setQ}
          placeholder="Family or variant…"
          className="min-w-0 flex-1 basis-60"
        />
        {suggested > 0 && (
          <FilterChip pressed={onlySuggested} onClick={() => setOnlySuggested((v) => !v)}>
            With suggestions ({trees.filter((t) => t.suggested > 0).length})
          </FilterChip>
        )}
      </div>
      {suggested > 0 && (
        <p className="max-w-[80ch] text-xs text-muted-foreground">
          A dashed row is a suggestion: its name is numbered after the entry above it. It is linked
          by {FAMILY_WORK.variant_link.by}, which waits for {FAMILY_WORK.variant_link.waitsFor}.
          Link and Not a variant are your override.
        </p>
      )}
      {!trees.length ? (
        <EmptyNote>No system has a variant yet.</EmptyNote>
      ) : !shown.length ? (
        <EmptyState
          action={
            <Btn
              variant="link"
              onClick={() => {
                setQ("");
                setOnlySuggested(false);
              }}
            >
              Show all families
            </Btn>
          }
        >
          No family matches.
        </EmptyState>
      ) : (
        <ul className="space-y-2">
          {shown.map((t) => (
            <DisclosureRow
              key={idOf(t)}
              title={
                <>
                  {names.of(t.root.drone)}
                  <Original of={names.original(idOf(t))} />
                </>
              }
              meta={summary(t)}
              open={openFirst.has(idOf(t)) !== flipped.has(idOf(t))}
              onToggle={() => flip(idOf(t))}
            >
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {chip(idOf(t))}
                  {t.root.drone.systemClass === "family" && <Tag>family</Tag>}
                  <ExploreLink focus={systemNodeId(idOf(t))} />
                </div>
                {classings(t.root).map((n) => (
                  <div key={n.drone.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <span className="min-w-0 text-xs text-muted-foreground">
                      {names.of(n.drone)} may be a family: {n.classing!.reason}. Worked by{" "}
                      {FAMILY_WORK.family_class.by}, which waits for{" "}
                      {FAMILY_WORK.family_class.waitsFor}.
                    </span>
                    <span className="flex flex-wrap gap-1.5">
                      <Btn
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          act(
                            () => catalog.setSystemClass(n.drone.id, "family"),
                            "Marked as a family",
                          )
                        }
                      >
                        Mark as family
                      </Btn>
                      <Btn
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() =>
                          act(
                            () => catalog.setSystemClass(n.drone.id, "platform"),
                            "Kept as a platform",
                          )
                        }
                      >
                        Not a family
                      </Btn>
                    </span>
                  </div>
                ))}
                <VariantList nodes={t.root.children} supportOf={supportOf} actions={actions} />
              </div>
            </DisclosureRow>
          ))}
        </ul>
      )}
      {merges.length > 0 && (
        <Panel title="One family under two entries" right={<Tag mono>{merges.length}</Tag>}>
          <p className="mb-3 text-xs text-muted-foreground">
            Merging keeps every claim of both; reports of either name land on one entry. Worked by{" "}
            {FAMILY_WORK.merge.by}. It waits for {FAMILY_WORK.merge.waitsFor}.
          </p>
          <ul className="divide-y divide-border">
            {merges.map((p) => (
              <ListRow
                key={p.id}
                stack
                title={
                  <p className="flex flex-wrap items-center gap-2">
                    Merge {chip(p.mergeId)} into {chip(p.keepId)}
                  </p>
                }
                subtitle={p.reason}
                actions={
                  <>
                    <Btn
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        act(
                          () => catalog.merge(p.keepId, p.mergeId, "family audit: same family"),
                          "Merged",
                        )
                      }
                    >
                      Merge
                    </Btn>
                    <Btn
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        act(() => catalog.markDistinct(p.keepId, p.mergeId), "Kept apart")
                      }
                    >
                      Different systems
                    </Btn>
                  </>
                }
              />
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

const idOf = (t: FamilyTree) => t.root.drone.id;
