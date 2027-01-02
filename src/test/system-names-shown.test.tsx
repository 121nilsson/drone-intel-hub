// @vitest-environment jsdom
import { act, useState, type ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { findSystems, systemNamed } from "@/entities/drone/find-systems";
import { systemNames } from "@/entities/drone/system-label";
import type { Drone } from "@/entities/drone/types";
import type { LinkGraph } from "@/entities/link-graph/types";
import type { Procurement } from "@/entities/procurement/types";
import { SystemName } from "@/features/catalog/catalog-rows";
import { SystemRelationsPanel } from "@/features/dossier/system-relations-panel";
import { FamiliesPage } from "@/features/families/families-page";
import { withShownNames } from "@/features/links/use-link-graph";
import { Ctx, type Services } from "@/shared/infra/services-context";
import { familyFigures } from "@/entities/drone/family-figures";
import { queueStandings } from "@/entities/drone/queue-standing";
import { supplyPivot } from "@/entities/drone/supply-pivot";
import { relationProblem } from "@/entities/drone/system-hierarchy";
import type { Candidate, NameOf } from "@/entities/drone/types";
import { linkedSystems, searchedNames, systemsById } from "@/features/dispatches/linked-systems";
import { rowSummary } from "@/features/intake/queue-plan";
import { LocalDroneRepository } from "@/shared/infra/storage/local-repository";
import { CommandSearch } from "@/shared/ui/command-search";
import { SystemChip } from "@/shared/ui/links";
import { SystemPicker } from "@/shared/ui/system-picker";

/**
 * A system stored under a Cyrillic name is shown, found and sorted by its Latin one on the pages, with
 * the original beside it; what is written still names the entry by its id.
 */
vi.mock("@/shared/infra/identity/variant-support.functions", () => ({
  fetchVariantSupport: vi.fn(async () => null),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, title }: { children: ReactNode; title?: string }) => (
    <a title={title}>{children}</a>
  ),
  useNavigate: () => vi.fn(),
}));
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "RU",
  operators: [],
  propulsion: "Unknown",
  summary: "",
  specs: [],
  rf: [],
  components: [],
  evolution: [],
  counterpartIds: [],
  createdAt: "",
  updatedAt: "",
  ...over,
});
const catalog = [
  drone("family", "Герань", { systemClass: "family" }),
  drone("g6", "Герань-6", { variantOfId: "family" }),
  drone("lancet", "Lancet", { cyrillic: "Ланцет" }),
  drone("seeker-a", "Герань-5К Seeker"),
  drone("seeker-b", "Герань-5К Сикер"),
];
const linkSystems = vi.fn(() => ({}));
const services = (drones: Drone[], seed: Drone[] = drones, attached = true) =>
  ({
    drones: {
      list: () => drones,
      get: (id: string) => drones.find((d) => d.id === id),
      subscribe: () => () => {},
    },
    seed: { drones: seed },
    attached,
    catalog: { linkSystems },
  }) as unknown as Services;
const inApp = (page: ReactNode, value = services(catalog)) => (
  <Ctx.Provider value={value}>{page}</Ctx.Provider>
);

describe("a system with a Cyrillic name", () => {
  it("stands in the Catalogue under its Latin name with the original beside it", () => {
    render(inApp(<SystemName d={catalog[1]!} />));
    expect(screen.getByText("Geran-6")).toBeTruthy();
    expect(screen.getByText("Герань-6")).toBeTruthy();
  });

  it("is found and shown on the Families page", async () => {
    render(inApp(<FamiliesPage />));
    fireEvent.change(screen.getByLabelText("Search families"), { target: { value: "geran-6" } });
    expect(await screen.findByText("Geran-6")).toBeTruthy();
    expect(screen.getByText("Герань-6")).toBeTruthy();
  });

  it("is found by the command search and by the Catalogue's", () => {
    render(inApp(<CommandSearch open onOpenChange={() => {}} trigger={<button>open</button>} />));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "geran-6" } });
    expect(screen.getByRole("option").textContent).toContain("Geran-6 Герань-6");
    const repo = new LocalDroneRepository();
    for (const d of catalog) repo.upsert(d);
    const found = (text: string) => repo.search(text).map((d) => d.id);
    expect(found("geran-6")).toEqual(["g6"]);
    expect(found("герань-6")).toEqual(["g6"]);
  });

  it("is found by the command search by a name with й or ş in it, as in the Catalogue", () => {
    const marked = [drone("lutyi", "Лютий"), drone("simsek", "Super Şimşek")];
    render(
      inApp(
        <CommandSearch open onOpenChange={() => {}} trigger={<button>open</button>} />,
        services(marked),
      ),
    );
    for (const typed of ["Лютий", "şimşek"]) {
      fireEvent.change(screen.getByRole("combobox"), { target: { value: typed } });
      expect(screen.getAllByRole("option")).toHaveLength(1);
    }
  });

  it("comes first in the command search when it is called just what was typed", () => {
    const many = [
      ...Array.from({ length: 9 }, (_, i) => drone(`m${i}`, `Monitor ${i}`)),
      drone("torch", "Torch"),
      drone("tor", "TOR"),
    ];
    render(
      inApp(
        <CommandSearch open onOpenChange={() => {}} trigger={<button>open</button>} />,
        services(many),
      ),
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "tor" } });
    const shown = screen.getAllByRole("option").map((o) => o.textContent);
    const systems = shown.filter((text) => /^(TOR|Torch|Monitor \d)/.test(text));
    expect(systems).toHaveLength(8);
    expect(systems[0]).toMatch(/^TOR/);
    expect(systems[1]).toMatch(/^Torch/);
  });

  it("is found in the feed by the posts filed under it", () => {
    const texts = searchedNames(catalog, systemNames(catalog).of);
    const [linked] = linkedSystems(["g6"], systemsById(catalog));
    expect(texts.get(linked!.id)).toContain("geran-6");
    expect(texts.get(linked!.id)).toContain("герань-6");
  });

  it("is a chip by the entry's name today, whatever name the record keeps", () => {
    render(inApp(<SystemChip id="g6" name="Герань 6" />));
    expect(screen.getByText("Geran-6")).toBeTruthy();
    expect(screen.getByTitle("Geran-6 (Герань-6)")).toBeTruthy();
  });

  it("keeps the given name for an entry the catalogue does not hold", () => {
    render(inApp(<SystemChip id="gone" name="Герань-9" />));
    expect(screen.getByText("Герань-9")).toBeTruthy();
  });
});

describe("a sentence or list made for a page", () => {
  const nameOf = systemNames(catalog).of;
  const spec = {
    key: "range",
    label: "Range",
    unit: "km",
    discoveredBy: "ai",
    claims: [{ value: 5, raw: "5 km", source: "Outlet", date: "2026-12-01T00:00:00.000Z" }],
  };
  const variant = (id: string, name: string) =>
    drone(id, name, { variantOfId: "family", specs: [spec] as unknown as Drone["specs"] });

  it("sorts a family's variants by the names it shows", () => {
    const list = [catalog[0]!, variant("v6", "Герань-6"), variant("v7", "Geran-7")];
    const names = familyFigures(list[0]!, list, {}, systemNames(list).of)!.attributes[0]!.lines;
    expect(names.map((v) => v.name)).toEqual(["Geran-6", "Geran-7"]);
  });

  it("sorts the systems of a part by the names it shows", () => {
    const part = { components: [{ part: "Kometa-M8" }] as unknown as Drone["components"] };
    const list = [drone("o", "Orlan-10", part), drone("a", "Аист", part)];
    const ids = (nameOf?: NameOf) =>
      supplyPivot(list, nameOf ? { nameOf } : {}).components[0]!.systems.map((s) => s.id);
    expect(ids(systemNames(list).of)).toEqual(["a", "o"]);
    expect(ids()).toEqual(["o", "a"]);
  });

  it("words why a relation cannot be, and why a name waits, by the name shown", () => {
    expect(relationProblem(catalog[0]!, catalog[1]!, "variant_of", catalog, nameOf)).toBe(
      "Geran-6 already descends from Geran",
    );
    const c = {
      id: "c",
      status: "pending",
      createdAt: "2026-12-29T00:00:00.000Z",
      source: "Outlet · x",
      extraction: { name: "Герань-6", confidence: 0.9, matchId: "g6" },
      nameMatchedAt: "2026-12-29T00:00:00.000Z",
    } as unknown as Candidate;
    const now = Date.parse("2026-12-30T00:00:00.000Z");
    const said = (nameOf?: Parameters<typeof queueStandings>[0]["nameOf"]) =>
      queueStandings({ candidates: [c], drones: catalog, now, nameOf }).get("c")!.resolves;
    expect(said(nameOf)).toContain("own name for Geran-6;");
    expect(said()).toContain("own name for Герань-6;");
    const system = { entry: catalog[1]!, name: "Герань-6" };
    expect(rowSummary(c, system, 1, undefined, now, nameOf).name).toBe("Geran-6");
  });
});

describe("two systems that are shown alike", () => {
  it("are told apart on a chip, which may say which of two is kept", () => {
    render(inApp(<SystemChip id="seeker-b" name="" />));
    expect(screen.getByText("Geran-5K Seeker (Герань-5К Сикер)")).toBeTruthy();
  });

  it("can each be picked", () => {
    const onPick = vi.fn();
    render(inApp(<SystemPicker label="System" options={catalog} onPick={onPick} />));
    for (const [at, id] of ["seeker-a", "seeker-b"].entries()) {
      fireEvent.change(screen.getByLabelText("System"), { target: { value: "geran-5k" } });
      const rows = within(screen.getByRole("list")).getAllByRole("button");
      expect(rows.map((r) => r.textContent)).toEqual([
        expect.stringContaining("Geran-5K SeekerГерань-5К Seeker"),
        expect.stringContaining("Geran-5K SeekerГерань-5К Сикер"),
      ]);
      fireEvent.click(rows[at]!);
      expect(onPick).toHaveBeenLastCalledWith(id);
    }
  });

  it("can each be typed where a name is typed, and neither is guessed", () => {
    const names = systemNames(catalog);
    const typed = (text: string) => systemNamed(catalog, text, names)?.id;
    expect(typed("Geran-5K Seeker (Герань-5К Сикер)")).toBe("seeker-b");
    expect(typed("герань-5к seeker")).toBe("seeker-a");
    expect(typed("Geran-5K Seeker")).toBeUndefined();
    expect(typed("geran-6")).toBe("g6");
    expect(typed("Герань-6")).toBe("g6");
    expect(typed(" ")).toBeUndefined();
  });

  it("links the one that was chosen, by its id", () => {
    render(inApp(<SystemRelationsPanel drone={catalog[2]!} catalog={catalog} />));
    fireEvent.change(screen.getByPlaceholderText("System name"), {
      target: { value: "Geran-5K Seeker (Герань-5К Сикер)" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    expect(linkSystems).toHaveBeenCalledWith("lancet", "seeker-b", "variant_of");
  });
});

describe("the names a page is given", () => {
  it("lead the search with the shown name, and leave it as it was without them", () => {
    const names = systemNames(catalog);
    expect(findSystems(catalog, "geran", { nameOf: names.of }).map((d) => d.id)).toEqual([
      "family",
      "seeker-a",
      "seeker-b",
      "g6",
    ]);
    expect(findSystems(catalog, "geran")).toEqual([]);
  });

  it("label the Links graph, which stays built on the stored names", () => {
    const node = { id: "system:g6", type: "system" as const, label: "Герань-6", refId: "g6" };
    const deal = { id: "deal:g6", type: "deal" as const, label: "Герань-6", refId: "g6" };
    const graph = {
      nodes: new Map([node, deal].map((n) => [n.id, { ...n, aliases: ["Г-6"] }])),
      edges: [],
      at: new Map(),
    } as unknown as LinkGraph;
    const shown = withShownNames(graph, systemNames(catalog));
    expect(shown.nodes.get("system:g6")).toMatchObject({
      label: "Geran-6",
      aliases: ["Герань-6", "Г-6"],
    });
    expect(shown.nodes.get("deal:g6")!.label).toBe("Герань-6");
    expect(graph.nodes.get("system:g6")!.label).toBe("Герань-6");
    expect(shown.stored).toBe(graph);
    // The store was read again and nothing changed: the page must not lay the graph out again.
    expect(withShownNames(graph, systemNames([...catalog]))).toBe(shown);
    const renamed = catalog.map((d) => (d.id === "g6" ? { ...d, name: "Герань-7" } : d));
    expect(withShownNames(graph, systemNames(renamed)).nodes.get("system:g6")!.label).toBe(
      "Geran-7",
    );
  });

  it("find a deal by the name its system is shown by", async () => {
    const { deals } = await import("@/entities/procurement/deals");
    const { fromProcurementSearchParams, matchesDeal } =
      await import("@/features/procurement/procurement-state");
    const record = {
      id: "p1",
      company: "Alabuga",
      product: "Герань-6",
      notes: "Contract value: The ministry ordered them for $2 billion",
      source: "Outlet",
      customer: "Ministry of Defence",
      currency: "USD",
      amount: "2 billion USD",
      createdAt: "2026-12-01T00:00:00.000Z",
      systemIds: ["g6"],
      systemNames: ["Герань-6"],
    } as unknown as Procurement;
    const [deal] = deals([record]);
    const names = systemNames(catalog);
    const read = {
      country: () => undefined,
      reportedAt: () => undefined,
      nameOf: names.of,
    };
    const asked = (q: string) =>
      matchesDeal(deal!, { ...fromProcurementSearchParams({}), q }, read);
    expect(asked("geran-6")).toBe(true);
    expect(asked("герань-6")).toBe(true);
    expect(asked("lancet")).toBe(false);
  });
});

describe("hydrating", () => {
  it("starts from the seed's names, as the server did, and then shows the stored ones", async () => {
    function Page() {
      const [d] = useState(catalog[1]!);
      return <SystemChip id={d.id} name={d.name} />;
    }
    const seed = [drone("g6", "Geran-6 seed")];
    const html = renderToString(inApp(<Page />, services(seed, seed, false)));
    expect(html).toContain("Geran-6 seed");
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);
    const onRecoverableError = vi.fn();
    await act(async () => {
      hydrateRoot(container, inApp(<Page />, services(catalog, seed)), { onRecoverableError });
    });
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.textContent).toBe("Geran-6");
    container.remove();
  });
});
