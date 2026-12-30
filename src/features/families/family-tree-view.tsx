import { Link } from "@tanstack/react-router";
import { evidenceOf, evidenceText } from "@/entities/drone/evidence";
import type { FamilyNode } from "@/entities/drone/family-tree";
import { headlineFigures } from "@/entities/drone/headline-figure";
import type { Drone } from "@/entities/drone/types";
import { cn } from "@/lib/utils";
import type { VariantSupport } from "@/shared/contracts/variant-support";
import { grouped } from "@/shared/ui/format";
import { Btn, StandingTag, Tag } from "@/shared/ui/primitives";
import { useSystemNames } from "@/shared/infra/use-services";

/** The variant's leading figure with its standing, and how many of its figures are confirmed. */
function Figures({ d }: { d: Drone }) {
  const [h] = headlineFigures(d, 1);
  const e = evidenceOf(d);
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs">
      {h && (
        <span className="inline-flex flex-wrap items-center gap-x-1.5">
          {h.label} {grouped(h.display)}
          {h.disputed && <StandingTag state="disputed" />}
          {h.unconfirmed && <StandingTag state="unconfirmed" />}
        </span>
      )}
      <span className={e.level === "confirmed" ? "text-success" : "text-muted-foreground"}>
        {evidenceText(e)}
      </span>
    </span>
  );
}

/** How far the archive has come with a suggested variant; nothing until it has been counted. */
function supportText(s: VariantSupport | undefined): string {
  if (!s) return "Suggested variant, by its name";
  if (s.conflictSources)
    return `Suggested variant, held back: ${s.conflictSources} ${s.conflictSources === 1 ? "source says" : "sources say"} otherwise`;
  return `Suggested variant, ${s.sources} of ${s.needed} sources`;
}

export interface NodeActions {
  busy: boolean;
  link: (childId: string, parentId: string) => void;
  decline: (childId: string, parentId: string) => void;
}

function Suggestion({
  node,
  support,
  actions,
}: {
  node: FamilyNode;
  support: VariantSupport | undefined;
  actions: NodeActions;
}) {
  const { sourceId, targetId } = node.suggestion!;
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="text-xs text-muted-foreground">{supportText(support)}</span>
      <span className="flex flex-wrap gap-1.5">
        <Btn size="sm" disabled={actions.busy} onClick={() => actions.link(sourceId, targetId)}>
          Link
        </Btn>
        <Btn
          size="sm"
          variant="ghost"
          disabled={actions.busy}
          onClick={() => actions.decline(sourceId, targetId)}
        >
          Not a variant
        </Btn>
      </span>
    </span>
  );
}

/** The Cyrillic spelling beside a shown name, where there is one. */
export function Original({ of }: { of: string | undefined }) {
  return of ? (
    <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">{of}</span>
  ) : null;
}

/** The variants under an entry, each under the one it descends from. */
export function VariantList({
  nodes,
  supportOf,
  actions,
}: {
  nodes: readonly FamilyNode[];
  supportOf: (childId: string, parentId: string) => VariantSupport | undefined;
  actions: NodeActions;
}) {
  const names = useSystemNames();
  return (
    <ul className="space-y-1.5 border-l border-border pl-3 sm:pl-4">
      {nodes.map((n) => (
        <li key={`${n.drone.id} ${n.suggestion?.id ?? ""}`} className="min-w-0 space-y-1.5">
          <div
            className={cn(
              "flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-md px-2.5 py-1.5",
              n.suggestion ? "border border-dashed border-border" : "bg-muted/50",
            )}
          >
            <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm [overflow-wrap:anywhere]">
              <Link
                to="/systems/$id"
                params={{ id: n.drone.id }}
                className="font-medium hover:text-primary"
              >
                {names.of(n.drone)}
                <Original of={names.original(n.drone.id)} />
              </Link>
              {n.drone.systemClass === "family" && <Tag>family</Tag>}
            </span>
            {n.suggestion ? (
              <Suggestion
                node={n}
                support={supportOf(n.suggestion.sourceId, n.suggestion.targetId)}
                actions={actions}
              />
            ) : (
              <Figures d={n.drone} />
            )}
          </div>
          {n.children.length > 0 && (
            <VariantList nodes={n.children} supportOf={supportOf} actions={actions} />
          )}
        </li>
      ))}
    </ul>
  );
}
