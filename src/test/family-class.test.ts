// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { catalogInvariants } from "@/entities/drone/catalog-invariants";
import {
  familyClassGate,
  genericUse as genericUseOf,
  withdrawFamilyClass,
  withFamilyClass,
} from "@/entities/drone/family-class";
import { catalogueView } from "@/entities/drone/identity-group";
import type { Drone, SpecAttribute, SystemRelationClaim } from "@/entities/drone/types";
import type { VerificationPostRow } from "@/shared/contracts/verification-repo";
import { setSystemClass } from "@/shared/infra/catalog/classification";
import { runFamilyPromotion } from "@/shared/infra/identity/family-promotion.server";
import { setServerServices } from "@/shared/infra/server-services.server";
import { identityLoopSetup } from "./fixtures/identity-loop";

const NOW = new Date("2026-12-08T12:00:00Z");
const DAY = 24 * 3_600_000;
const AT = NOW.toISOString();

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
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

const variantOf = (parentId: string): SystemRelationClaim => ({
  id: `rel-${parentId}-variant_of`,
  targetSystemId: parentId,
  kind: "variant_of",
  status: "verified",
  date: "2026-01-01",
  source: "test",
});

const figure = (key: string): SpecAttribute => ({
  key,
  label: key,
  unit: "km",
  discoveredBy: "ai",
  claims: [
    { id: `${key}-1`, value: 40, raw: "40 km", source: "A · https://a.test/1", date: "2026-02-01" },
    { id: `${key}-2`, value: 40, raw: "40 km", source: "B · https://b.test/2", date: "2026-02-02" },
  ],
});

const post = (id: string, outlet: string, text: string): VerificationPostRow => ({
  id,
  sourceName: outlet,
  url: `https://example.test/${id}`,
  text,
  contentHash: null,
});

/** The pure reader takes posts as the loop hands them over. */
const genericUse = (names: string[], rows: VerificationPostRow[]) =>
  genericUseOf(
    names,
    rows.map((r) => ({ id: r.id, outlet: r.sourceName ?? "", text: r.text })),
  );

const lancetFamily = () => [
  drone("lancet", "Lancet"),
  drone("lancet-1", "Lancet-1", { relations: [variantOf("lancet")] }),
  drone("lancet-3", "Lancet-3", { relations: [variantOf("lancet")] }),
];

const generic = [
  post("p1", "Militarnyi", "Russian Lancets struck two howitzers near Kupiansk."),
  post("p2", "Defense Express", "The Lancet family of loitering munitions keeps growing."),
];

describe("genericUse", () => {
  it("counts plurals and family words per independent source, never a numbered form", () => {
    expect(genericUse(["Lancet"], generic).sources).toBe(2);
    expect(
      genericUse(
        ["Lancet"],
        [post("p3", "A", "A Lancet-3 hit a tank."), post("p4", "B", "One Lancet.")],
      ).sources,
    ).toBe(0);
    expect(genericUse(["Шахед"], [post("p5", "C", "Ночью летели Шахеды.")]).sources).toBe(1);
  });
});

describe("familyClassGate", () => {
  it("classes a base with two verified variants, few figures and generic use", () => {
    const view = lancetFamily();
    const g = familyClassGate(view[0]!, view, genericUse(["Lancet"], generic));
    expect(g).toMatchObject({ pass: true, children: ["lancet-1", "lancet-3"], blocks: [] });
  });

  it("never makes Mavic 3 a family: a numbered name is a build standard", () => {
    const view = [
      drone("mavic-3", "Mavic 3"),
      drone("mavic-3-pro", "Mavic 3 Pro", { relations: [variantOf("mavic-3")] }),
      drone("mavic-3t", "Mavic 3T", { relations: [variantOf("mavic-3")] }),
    ];
    const uses = genericUse(
      ["Mavic 3"],
      [
        post("m1", "A", "Mavic 3 drones were seen over the front."),
        post("m2", "B", "Mavic 3 drones remain the commonest scouts."),
      ],
    );
    const g = familyClassGate(view[0]!, view, uses);
    expect(g.pass).toBe(false);
    expect(g.blocks).toContain(
      "a name with a numbered designation is a build standard, not an umbrella",
    );
  });

  it("does not class a platform with many figures of its own", () => {
    const view = lancetFamily();
    view[0] = { ...view[0]!, specs: ["range", "speed", "warhead", "endurance"].map(figure) };
    const g = familyClassGate(view[0], view, genericUse(["Lancet"], generic));
    expect(g.pass).toBe(false);
    expect(g.blocks.join()).toMatch(/well-sourced figures/);
  });

  it("needs two verified variants and two generic sources", () => {
    const view = lancetFamily().slice(0, 2);
    expect(familyClassGate(view[0]!, view, genericUse(["Lancet"], generic)).pass).toBe(false);
    const all = lancetFamily();
    expect(familyClassGate(all[0]!, all, genericUse(["Lancet"], generic.slice(0, 1))).pass).toBe(
      false,
    );
  });

  it("leaves an entry alone once an analyst has set its class", () => {
    const view = lancetFamily();
    view[0] = { ...view[0]!, classReview: { systemClass: null, at: AT, by: "analyst" } };
    expect(familyClassGate(view[0], view, genericUse(["Lancet"], generic)).pass).toBe(false);
  });
});

describe("withdrawal and invariants", () => {
  it("withdraws the class and keeps the marker, and an analyst's class is never withdrawn", () => {
    const view = lancetFamily();
    const uses = genericUse(["Lancet"], generic);
    const classed = withFamilyClass(view[0]!, familyClassGate(view[0]!, view, uses), uses, AT);
    expect(classed.systemClass).toBe("family");
    const back = withdrawFamilyClass(classed, "test", AT)!;
    expect(back.systemClass).toBeUndefined();
    expect(back.classAuto).toMatchObject({ revokedAt: AT, flaps: 1 });
    const owned = {
      ...classed,
      classReview: { systemClass: "family" as const, at: AT, by: "analyst" as const },
    };
    expect(withdrawFamilyClass(owned, "test", AT)).toBeUndefined();
  });

  it("an automatic family that lost its variants is an invariant violation it owns", () => {
    const view = lancetFamily();
    const uses = genericUse(["Lancet"], generic);
    const classed = withFamilyClass(view[0]!, familyClassGate(view[0]!, view, uses), uses, AT);
    const stored = [classed, view[1]!, { ...view[2]!, relations: [] }];
    const v = catalogInvariants(stored, catalogueView(stored)).find(
      (x) => x.invariant === "family_unsupported",
    );
    expect(v?.owner).toEqual({ kind: "family", droneId: "lancet" });
  });

  it("an analyst setting the class records a review the loop respects", () => {
    const store = new Map([["lancet", drone("lancet", "Lancet")]]);
    const deps = {
      drones: {
        get: (id: string) => store.get(id),
        upsert: (d: Drone) => void store.set(d.id, d),
      },
    } as unknown as Parameters<typeof setSystemClass>[2];
    const next = setSystemClass("lancet", "family", deps, AT)!;
    expect(next.classReview).toEqual({ systemClass: "family", at: AT, by: "analyst" });
  });
});

describe("runFamilyPromotion", () => {
  beforeEach(() => vi.unstubAllEnvs());
  afterEach(() => {
    vi.unstubAllEnvs();
    setServerServices(null);
  });

  it("classes a family, records it, and withdraws it when the reports stop saying so", async () => {
    const env = await identityLoopSetup(lancetFamily(), { reports: { Lancet: generic }, at: AT });
    const r = await runFamilyPromotion({ now: NOW, maxApply: 1 });
    expect(r.applied).toEqual(["lancet"]);
    expect((await env.stored("lancet"))?.systemClass).toBe("family");
    expect(env.events.map((e) => e.action)).toEqual(["family_class_auto_applied"]);
    // Not rechecked within a day; after it, with the generic use gone, withdrawn.
    env.setReports({ Lancet: [] });
    expect((await runFamilyPromotion({ now: NOW, maxApply: 1 })).withdrawn).toEqual([]);
    const later = await runFamilyPromotion({ now: new Date(NOW.getTime() + DAY), maxApply: 1 });
    expect(later.withdrawn).toEqual(["lancet"]);
    const back = (await env.stored("lancet"))!;
    expect(back.systemClass).toBeUndefined();
    expect(back.classAuto?.revokedAt).toBeDefined();
    expect(env.events.map((e) => e.action)).toEqual([
      "family_class_auto_applied",
      "family_class_auto_unapplied",
    ]);
    expect(JSON.stringify(await env.all())).not.toMatch(/"by":"analyst"/);
  });

  it("changes nothing when switched off", async () => {
    vi.stubEnv("IDENTITY_FAMILY", "off");
    const env = await identityLoopSetup(lancetFamily(), { reports: { Lancet: generic }, at: AT });
    const r = await runFamilyPromotion({ now: NOW, maxApply: 1 });
    expect(r).toMatchObject({ ran: false, reason: "switched off" });
    expect((await env.stored("lancet"))?.systemClass).toBeUndefined();
    expect(env.events).toEqual([]);
  });
});
