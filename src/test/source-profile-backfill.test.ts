import { describe, expect, it } from "vitest";
import { SEED_SOURCES } from "@/entities/source/seed";
import type { MonitoredSource } from "@/entities/source/types";
import type {
  Collection,
  CollectionMap,
  DocumentStore,
  VersionedDoc,
} from "@/shared/contracts/store";
import { LocalSourceRepository } from "@/shared/infra/storage/local/source-repository";

/** A store holding sources written before the seed classified them. */
class SourceStore implements DocumentStore {
  docs = new Map<string, { doc: MonitoredSource; rev: number }>();
  constructor(rows: MonitoredSource[]) {
    rows.forEach((doc) => this.docs.set(doc.id, { doc, rev: 1 }));
  }
  async load<C extends Collection>() {
    return [...this.docs.values()] as unknown as VersionedDoc<CollectionMap[C]>[];
  }
  async seed() {}
  async put<C extends Collection>(_c: C, doc: CollectionMap[C], expected: number | null) {
    const d = doc as unknown as MonitoredSource;
    const rev = (this.docs.get(d.id)?.rev ?? 0) + 1;
    void expected;
    this.docs.set(d.id, { doc: d, rev });
    return rev;
  }
  async remove() {}
}

const older = (id: string, over: Partial<MonitoredSource> = {}): MonitoredSource => {
  const { kind: _k, alignment: _a, ...bare } = SEED_SOURCES.find((s) => s.id === id)!;
  void _k;
  void _a;
  return { ...bare, ...over };
};

describe("seed profiles reach stored sources", () => {
  it("fills kind and alignment on a stored source that has none, and saves it", async () => {
    const store = new SourceStore([older("rybar")]);
    const repo = new LocalSourceRepository();
    await repo.attach(store);
    await repo.flush();
    expect(repo.list().find((s) => s.id === "rybar")).toMatchObject({
      kind: "milblogger",
      alignment: "RU",
    });
    expect(store.docs.get("rybar")!.doc).toMatchObject({ kind: "milblogger", alignment: "RU" });
  });

  it("never overwrites an analyst's value, set or cleared", async () => {
    const store = new SourceStore([
      older("rybar", { kind: "aggregator", profileBy: "analyst" }),
      older("wargonzo", { profileBy: "analyst" }),
    ]);
    const repo = new LocalSourceRepository();
    await repo.attach(store);
    await repo.flush();
    const by = (id: string) => repo.list().find((s) => s.id === id)!;
    expect(by("rybar")).toMatchObject({ kind: "aggregator" });
    expect(by("rybar").alignment).toBeUndefined();
    expect(by("wargonzo").kind).toBeUndefined();
    expect(store.docs.get("wargonzo")!.doc.kind).toBeUndefined();
  });
});
