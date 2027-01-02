import { meetsFigure, parseFigureFilters } from "@/entities/drone/figure-filter";
import { roleFacetsOf } from "@/entities/drone/role-class";
import { organizationKey, type Drone, type NameOf } from "@/entities/drone/types";
import { ensureClaimIds } from "@/entities/drone/claim-review";
import { catalogueView, isVirtual } from "@/entities/drone/identity-group";
import { systemNames } from "@/entities/drone/system-label";
import { ACTIVE_SEED_DRONES, SEED_DRONES } from "@/entities/drone/seed";
import { effectiveInstallationId, effectivePropulsionId } from "@/entities/normalization/taxonomy";
import { rfBandKey } from "@/entities/normalization/rf-band";
import {
  detectProtocols,
  effectiveIeeeBands,
  effectiveNatoBands,
  linkIsFiber,
} from "@/entities/normalization/rf";
import type {
  CatalogFacets,
  ConfirmedDroneEdits,
  DroneRepository,
} from "@/shared/contracts/repository";
import type { DocumentStore } from "@/shared/contracts/store";
import { CachedRepository } from "./cached-repository";

/** Both sides of a search go through this: a letter with a mark (й, ş) is two characters after it. */
const norm = (s: string) => s.toLowerCase().normalize("NFKD");

/** What a search looks in. `shown` is the name the pages show the entry by. */
export function droneHaystack(d: Drone, shown = "") {
  return norm(
    [
      shown,
      d.name,
      d.cyrillic ?? "",
      ...d.aliases,
      d.manufacturer ?? "",
      ...d.components.map((c) => `${c.manufacturer} ${c.part}`),
    ].join(" | "),
  );
}

/**
 * The systems a typed text finds, as the Catalog finds them, for a list that shows only a few: the
 * one called exactly that first, then names that begin with it, then the rest in the order given.
 */
export function matchSystems(
  drones: readonly Drone[],
  typed: string,
  nameOf: NameOf,
  limit: number,
): Drone[] {
  const q = norm(typed.trim());
  const rank = (d: Drone) => {
    const shown = norm(nameOf(d));
    if (shown === q) return 0;
    const others = [d.name, d.cyrillic, ...d.aliases].flatMap((n) => (n ? norm(n) : []));
    if (others.includes(q)) return 1;
    if (shown.startsWith(q)) return 2;
    return others.some((n) => n.startsWith(q)) ? 3 : 4;
  };
  return drones
    .filter((d) => droneHaystack(d, nameOf(d)).includes(q))
    .map((d) => ({ d, rank: rank(d) }))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map(({ d }) => d);
}

export class LocalDroneRepository extends CachedRepository<"drones"> implements DroneRepository {
  get confirmed(): ConfirmedDroneEdits {
    return {
      read: (id) => this.readConfirmed(id),
      edit: (id, apply) => this.editConfirmed(id, apply),
      editAll: (ids, apply) => this.editAll(ids, apply),
      create: (drone) => this.createConfirmed(drone),
      guarded: this.store?.guardedDroneChange ? (change) => this.changeGuarded(change) : undefined,
    };
  }

  constructor() {
    super("drones", SEED_DRONES);
  }
  /**
   * Backfill identities for catalogs written before `SpecClaim.id` existed. One write per affected
   * entry, immediately after load, so a review given later always has a stable key to refer to.
   */
  override async attach(store: DocumentStore) {
    await super.attach(store);
    const normalized = this.items.map((drone) => ensureClaimIds(drone));
    const changed = normalized.filter((drone, i) => drone !== this.items[i]);
    if (!changed.length) return;
    this.items = normalized;
    for (const drone of changed) this.save(drone);
  }
  get(id: string) {
    return this.items.find((d) => d.id === id);
  }
  /**
   * The catalogue as a reader sees it (merge groups as one entry, donors hidden), computed once
   * per stored list. Read-only: `list`, `get` and every write stay on the stored documents.
   */
  catalogue(): Drone[] {
    return catalogueView(this.items);
  }
  catalogueGet(id: string): Drone | undefined {
    return this.catalogue().find((d) => d.id === id);
  }
  /**
   * A merge group's union is a reader's view of several documents. Saving it over one would be a
   * silent hard merge that duplicates every claim, so no write path accepts it.
   */
  protected override assertWritable(drone: Drone) {
    if (isVirtual(drone))
      throw new Error(
        `Entry ${drone.id} is a read-only view of a merge group. Write to the stored entry instead.`,
      );
  }
  upsert(drone: Drone, replay?: (fresh: Drone) => Drone) {
    this.assertWritable(drone);
    const i = this.items.findIndex((d) => d.id === drone.id);
    this.items =
      i >= 0 ? this.items.map((d) => (d.id === drone.id ? drone : d)) : [...this.items, drone];
    this.save(drone, replay);
  }
  private async editAll(ids: readonly string[], apply: (drone: Drone) => Drone) {
    const wanted = new Set(ids);
    const docs: Drone[] = [];
    this.items = this.items.map((drone) => {
      if (!wanted.has(drone.id)) return drone;
      const next = apply(drone);
      this.assertWritable(next);
      docs.push(next);
      return next;
    });
    if (docs.length) await this.saveAll(docs, apply);
  }
  remove(id: string) {
    this.items = this.items.filter((d) => d.id !== id);
    this.drop(id);
  }
  /**
   * Seed entries the catalog does not have yet, the counterpart of the Sources page's "Load
   * default sources". Manual on purpose: an analyst who merged or deleted a seeded system
   * decided it does not belong, and no background process may put it back - an automatic
   * version of this once ran on every load and undid merges, resurrecting a merged-away
   * saab-giraffe-1x every time the page was reloaded.
   */
  addMissingDefaults(): number {
    const existingIds = new Set(this.items.map((d) => d.id));
    const missing = ACTIVE_SEED_DRONES.filter((d) => !existingIds.has(d.id));
    for (const d of missing) {
      this.items = [...this.items, d];
      this.save(d);
    }
    this.emit();
    return missing.length;
  }
  search(query: string, f: CatalogFacets = {}) {
    const q = norm(query.trim());
    const figures = parseFigureFilters(f.figures ?? []);
    const names = systemNames(this.items);
    return this.catalogue().filter((d) => {
      if (q && !droneHaystack(d, names.of(d)).includes(q)) return false;
      if (f.domains?.length && !f.domains.includes(d.domain)) return false;
      if (f.origin?.length && !f.origin.includes(d.origin)) return false;
      if (f.operators?.length && !d.operators.some((o) => f.operators!.includes(o))) return false;
      if (
        f.makers?.length &&
        !(d.manufacturer && f.makers.includes(organizationKey(d.manufacturer)))
      )
        return false;
      if (f.bands?.length) {
        // Spellings that differ only in case or separators are one band ("2.4_GHz", "2.4 GHz").
        const keys = f.bands.map(rfBandKey);
        if (!d.rf.some((r) => keys.includes(rfBandKey(r.band)))) return false;
      }
      if (f.propulsion?.length && !f.propulsion.includes(d.propulsion)) return false;
      if (
        f.ieeeBands?.length &&
        !d.rf.some((r) => effectiveIeeeBands(r).some((b) => f.ieeeBands!.includes(b)))
      )
        return false;
      if (
        f.natoBands?.length &&
        !d.rf.some((r) => effectiveNatoBands(r).some((b) => f.natoBands!.includes(b)))
      )
        return false;
      if (f.propulsionIds?.length) {
        const id = effectivePropulsionId(d);
        // "none" is the choice for an entry whose propulsion maps onto no family.
        if (!f.propulsionIds.includes(id ?? "none")) return false;
      }
      if (f.installationIds?.length) {
        const id = effectiveInstallationId(d);
        if (!id || !f.installationIds.includes(id)) return false;
      }
      if (
        f.protocols?.length &&
        !d.rf.some((r) => {
          const ids = r.protocols?.length
            ? r.protocols
            : detectProtocols(`${r.band} ${r.notes ?? ""}`);
          return ids.some((p) => f.protocols!.includes(p));
        })
      )
        return false;
      if (f.scope?.length && !f.scope.includes(d.scope ?? "none")) return false;
      if (f.fiberOnly && !d.rf.some((r) => linkIsFiber(r))) return false;
      if (!figures.every((x) => meetsFigure(d, x, f.confirmedFigures))) return false;
      if (f.roles?.length && !roleFacetsOf(d).some((r) => f.roles!.includes(r))) return false;
      return true;
    });
  }
}
