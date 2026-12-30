import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  isRelationActive,
  lineage,
  RELATION_KINDS,
  relationProblem,
  resolveRelations,
} from "@/entities/drone/system-hierarchy";
import { systemNamed } from "@/entities/drone/find-systems";
import { isDisputed } from "@/entities/drone/reapply";
import { relationDemotionInForce } from "@/entities/drone/relation-auto";
import { SCOPES, SCOPE_LABEL } from "@/entities/drone/scope-class";
import type {
  Drone,
  DroneScope,
  FlightProfile,
  RelationKind,
  SystemClass,
} from "@/entities/drone/types";
import { useServices, useSystemNames } from "@/shared/infra/use-services";
import { Btn, EmptyNote, Panel, Tag, Eyebrow } from "@/shared/ui/primitives";
import { SystemChip } from "@/shared/ui/links";
import { Input, Select } from "@/shared/ui/fields";
import {
  FLIGHT_PROFILE_LABEL,
  RELATION_LABEL,
  STORED_KIND_HINT,
  SYSTEM_CLASS_LABEL,
} from "@/shared/ui/relation-labels";

/**
 * Every relation of an entry, read the one way the catalogue reads them (system-hierarchy.ts):
 * what it is a variant of, what is derived from it, its subsystems and effectors, what carries
 * it, its counterparts. Suggested relations wait here for the analyst; a link the analyst makes
 * or removes is one of the stored kinds, from the entry that depends on the other.
 */

/** The entry's place in its family, top first: [Geran] → Geran-3. */
export function FamilyBreadcrumb({ drone, catalog }: { drone: Drone; catalog: readonly Drone[] }) {
  const names = useSystemNames();
  const chain = useMemo(() => lineage(drone, catalog).reverse(), [drone, catalog]);
  if (!chain.length && !drone.systemClass) return null;
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      {drone.systemClass && <Tag mono>{SYSTEM_CLASS_LABEL[drone.systemClass]}</Tag>}
      {chain.map((d) => (
        <span key={d.id} className="inline-flex items-center gap-1.5">
          <Link to="/systems/$id" params={{ id: d.id }} className="hover:text-primary">
            {names.of(d)}
          </Link>
          <span aria-hidden>→</span>
        </span>
      ))}
      {chain.length > 0 && <span className="text-foreground">{names.of(drone)}</span>}
    </p>
  );
}

export function SystemRelationsPanel({
  drone,
  catalog,
}: {
  drone: Drone;
  catalog: readonly Drone[];
}) {
  const svc = useServices();
  const names = useSystemNames();
  const [busy, setBusy] = useState(false);
  const [targetName, setTargetName] = useState("");
  const [kind, setKind] = useState<RelationKind>("variant_of");
  const edges = useMemo(() => resolveRelations(drone, catalog), [drone, catalog]);
  const pending = (drone.relations ?? []).filter(
    (r) => !r.review && !isRelationActive(r) && r.status === "candidate",
  );
  const byId = useMemo(() => new Map(catalog.map((d) => [d.id, d])), [catalog]);
  const target = useMemo(
    () => systemNamed(catalog, targetName, names),
    [catalog, targetName, names],
  );
  const problem = target ? relationProblem(drone, target, kind, catalog, names.of) : undefined;

  // Who set the flight profile: it changes the bounds, so the page says what it rests on.
  const profileAuto = drone.flightProfileAuto;
  const profileNote = drone.flightProfileReview
    ? drone.flightProfileReview.profile
      ? "set by analyst"
      : "cleared by analyst"
    : drone.flightProfile && profileAuto && !profileAuto.revokedAt
      ? `set by the system from ${profileAuto.sources} sources that call it a ballistic missile`
      : !drone.flightProfile && profileAuto?.revokedAt
        ? "withdrawn by the system"
        : "";
  const run = (what: () => unknown, done: string) => {
    setBusy(true);
    try {
      if (what() === undefined)
        toast.error("Nothing changed: refused, or the entry changed meanwhile.");
      else toast.success(done);
    } finally {
      setBusy(false);
    }
  };

  const groups = useMemo(() => {
    const by = new Map<string, typeof edges>();
    for (const e of edges) by.set(e.displayKind, [...(by.get(e.displayKind) ?? []), e]);
    return [...by.entries()];
  }, [edges]);

  return (
    <Panel id="variants" title="Relations">
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">Kind of system</span>
          <Select
            size="sm"
            aria-label="Kind of system"
            value={drone.systemClass ?? ""}
            disabled={busy}
            onChange={(e) =>
              run(
                () =>
                  svc.catalog.setSystemClass(
                    drone.id,
                    (e.target.value || null) as SystemClass | null,
                  ),
                "Kind of system saved",
              )
            }
          >
            <option value="">Not set</option>
            {(Object.keys(SYSTEM_CLASS_LABEL) as SystemClass[]).map((c) => (
              <option key={c} value={c}>
                {SYSTEM_CLASS_LABEL[c]}
              </option>
            ))}
          </Select>
          <span className="text-xs text-muted-foreground">Scope</span>
          <Select
            size="sm"
            aria-label="Scope"
            title="Whether the system is unmanned, defends against drones and air threats, or is something else. The system sets it from the reports; a choice here is final."
            value={drone.scope ?? ""}
            disabled={busy}
            onChange={(e) =>
              run(
                () => svc.catalog.setScope(drone.id, (e.target.value || null) as DroneScope | null),
                "Scope saved",
              )
            }
          >
            <option value="">Not known yet</option>
            {SCOPES.map((s) => (
              <option key={s} value={s}>
                {SCOPE_LABEL[s]}
              </option>
            ))}
          </Select>
          <span className="text-xs text-muted-foreground">Flight profile</span>
          <Select
            size="sm"
            aria-label="Flight profile"
            title="A ballistic missile is checked against ballistic speed, apogee and range bounds instead of the general ones."
            value={drone.flightProfile ?? ""}
            disabled={busy}
            onChange={(e) =>
              run(
                () =>
                  svc.catalog.setFlightProfile(
                    drone.id,
                    (e.target.value || null) as FlightProfile | null,
                  ),
                "Flight profile saved",
              )
            }
          >
            <option value="">General</option>
            {(Object.keys(FLIGHT_PROFILE_LABEL) as FlightProfile[]).map((p) => (
              <option key={p} value={p}>
                {FLIGHT_PROFILE_LABEL[p]}
              </option>
            ))}
          </Select>
          {profileNote && <span className="text-xs text-muted-foreground">({profileNote})</span>}
        </div>

        {groups.length ? (
          groups.map(([display, list]) => (
            <div key={display}>
              <Eyebrow>{RELATION_LABEL[display as keyof typeof RELATION_LABEL].many}</Eyebrow>
              <ul className="mt-1 space-y-1">
                {list.map((e) => (
                  <li
                    key={`${display}-${e.target.id}`}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <SystemChip id={e.target.id} name={e.target.name} />
                    {e.kind === "counterpart_to" && (
                      <Link
                        to="/counterparts"
                        search={{ a: drone.id, b: e.target.id }}
                        className="text-xs text-primary hover:underline"
                      >
                        compare →
                      </Link>
                    )}
                    {e.claim?.role && (
                      <span className="text-xs text-muted-foreground">{e.claim.role}</span>
                    )}
                    {e.claim?.auto && !e.claim.review && e.direction === "outgoing" && (
                      <Tag
                        tone="success"
                        title={e.claim.auto.quotes[0]?.passage ?? "Stated by the archive"}
                      >
                        verified by archive · {e.claim.auto.sources} sources
                      </Tag>
                    )}
                    <Btn
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        run(() => svc.catalog.unlinkSystems(drone.id, e.target.id), "Unlinked")
                      }
                    >
                      Unlink
                    </Btn>
                  </li>
                ))}
              </ul>
            </div>
          ))
        ) : (
          <EmptyNote>No relations recorded.</EmptyNote>
        )}

        {pending.length > 0 && (
          <div>
            <Eyebrow>Suggested by reports</Eyebrow>
            <ul className="mt-1 space-y-2">
              {pending.map((r) => {
                const t = byId.get(r.targetSystemId);
                return (
                  <li key={r.id} className="space-y-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="text-muted-foreground">{RELATION_LABEL[r.kind].one}</span>
                      {t ? <SystemChip id={t.id} name={t.name} /> : <span>{r.targetSystemId}</span>}
                      {r.auto?.revokedAt && <Tag tone="warning">withdrawn by the system</Tag>}
                      {r.auto?.revokedAt && isDisputed(r.auto) && <Tag tone="danger">disputed</Tag>}
                      <Btn
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          run(
                            // Confirming refuses a second parent; putting one back restores what was.
                            () =>
                              relationDemotionInForce(r)
                                ? svc.catalog.restoreRelation(drone.id, r.id)
                                : svc.catalog.reviewRelation(drone.id, r.id, "confirmed"),
                            relationDemotionInForce(r) ? "Put back" : "Confirmed",
                          )
                        }
                      >
                        {relationDemotionInForce(r) ? "Put it back" : "Confirm"}
                      </Btn>
                      <Btn
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() =>
                          run(
                            () => svc.catalog.reviewRelation(drone.id, r.id, "rejected"),
                            "Turned down",
                          )
                        }
                      >
                        Reject
                      </Btn>
                    </p>
                    {relationDemotionInForce(r) && (
                      <p className="text-xs text-muted-foreground">
                        Returned to candidate by the system on {r.demotedAuto!.at.slice(0, 10)}:{" "}
                        {r.demotedAuto!.reason}
                      </p>
                    )}
                    {r.evidence && (
                      <p className="text-xs italic text-muted-foreground">“{r.evidence}”</p>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <form
          className="space-y-2 border-t border-border pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!target || problem) return;
            run(() => svc.catalog.linkSystems(drone.id, target.id, kind), "Linked");
            setTargetName("");
          }}
        >
          <p className="text-xs text-muted-foreground">
            Link from this entry: {names.of(drone)} is <em>{STORED_KIND_HINT[kind]}</em>.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              size="sm"
              aria-label="Relation"
              value={kind}
              onChange={(e) => setKind(e.target.value as RelationKind)}
            >
              {RELATION_KINDS.map((k) => (
                <option key={k} value={k}>
                  {RELATION_LABEL[k].one}
                </option>
              ))}
            </Select>
            <Input
              aria-label="System"
              list="relation-targets"
              className="min-w-0 flex-1 text-xs"
              placeholder="System name"
              value={targetName}
              onChange={(e) => setTargetName(e.target.value)}
            />
            <datalist id="relation-targets">
              {catalog
                .filter((d) => d.id !== drone.id)
                .map((d) => (
                  <option key={d.id} value={names.text(d)} />
                ))}
            </datalist>
            <Btn size="sm" type="submit" disabled={busy || !target || !!problem}>
              Link
            </Btn>
          </div>
          {problem && <p className="text-xs text-destructive">{problem}</p>}
        </form>
      </div>
    </Panel>
  );
}
