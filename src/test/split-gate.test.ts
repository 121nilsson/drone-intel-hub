import { describe, expect, it } from "vitest";
import {
  analystUndidSplit,
  restoreName,
  settleAnalystUndo,
  splitCandidates,
  splitChildId,
  splitDocs,
  splitGate,
  unsplitDocs,
} from "@/entities/drone/split-gate";
import { isRelationActive } from "@/entities/drone/system-hierarchy";
import { variantClaim } from "@/entities/drone/relation-auto";
import type { RelationSupport } from "@/entities/drone/relation-support";
import type { AliasClaim, Drone, SpecClaim } from "@/entities/drone/types";

const AT = "2026-12-01T00:00:00.000Z";

const drone = (id: string, name: string, over: Partial<Drone> = {}): Drone => ({
  id,
  name,
  aliases: [],
  domain: "Air",
  origin: "US",
  operators: ["UA"],
  propulsion: "Rocket",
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

const alias = (name: string, over: Partial<AliasClaim> = {}): AliasClaim => ({
  id: `alias-${name.toLowerCase().replace(/\W+/g, "")}`,
  alias: name,
  status: "verified",
  firstSeen: "2026-01-01T00:00:00.000Z",
  ...over,
});

/** A figure filed under the entry because its post named `via`. */
const filed = (id: string, via: string): SpecClaim =>
  ({
    id,
    value: 120,
    source: "Outlet",
    sourceId: `post-${id}`,
    lineage: { promptVersion: "t", ruleIds: [], matchedVia: "alias", matchedName: via },
  }) as unknown as SpecClaim;

const pac3 = (over: Partial<Drone> = {}) =>
  drone("pac-3", "PAC-3", {
    aliases: ["Patriot PAC-3", "PAC-3 MSE"],
    aliasClaims: [alias("Patriot PAC-3"), alias("PAC-3 MSE")],
    specs: [
      {
        key: "range",
        label: "Range",
        unit: "km",
        discoveredBy: "ai",
        claims: [filed("c1", "PAC-3 MSE"), filed("c2", "PAC-3")],
      },
    ],
    ...over,
  });

const stated: RelationSupport = {
  reports: 3,
  sources: 2,
  conflictSources: 0,
  quotes: [{ postId: "p1", passage: "the pac-3 mse, an upgraded version of the pac-3" }],
};

describe("splitCandidates", () => {
  it("offers a distinctive verified alias with figures filed through it", () => {
    const found = splitCandidates([pac3()]);
    expect(found.map((c) => c.claim.alias)).toEqual(["PAC-3 MSE"]);
    expect(found[0]!.filed).toBe(1);
  });

  it("leaves an alias an analyst ruled on, one the alias loop applied, one another entry holds, and one with nothing filed", () => {
    const reviewed = pac3({
      aliasClaims: [
        alias("PAC-3 MSE", { review: { verdict: "confirmed", by: "analyst", at: AT } as never }),
      ],
    });
    expect(splitCandidates([reviewed])).toEqual([]);
    const auto = pac3({
      aliasClaims: [alias("PAC-3 MSE", { auto: { at: AT } as never })],
    });
    expect(splitCandidates([auto])).toEqual([]);
    expect(splitCandidates([pac3(), drone("mse", "PAC-3 MSE")])).toEqual([]);
    expect(splitCandidates([pac3({ specs: [] })])).toEqual([]);
  });

  it("leaves an entry that is a merge group of other systems", () => {
    const donor = drone("other", "Other", { mergedInto: "pac-3", mergedBy: "analyst" });
    expect(splitCandidates([pac3(), donor])).toEqual([]);
  });
});

describe("splitGate", () => {
  const candidate = { parent: pac3(), claim: alias("PAC-3 MSE") };

  it("passes on two sources stating the variant and none against", () => {
    const d = splitGate(candidate, stated, Date.parse(AT));
    expect(d.pass).toBe(true);
    expect(d.reasons.join()).toMatch(/2 independent sources state "PAC-3 MSE" is a variant/);
  });

  it("refuses too few sources or any contradiction", () => {
    expect(splitGate(candidate, { ...stated, sources: 1 }, Date.parse(AT)).pass).toBe(false);
    expect(splitGate(candidate, { ...stated, conflictSources: 1 }, Date.parse(AT)).pass).toBe(
      false,
    );
  });
});

describe("split and its undo", () => {
  const split = (parent = pac3()) =>
    splitDocs({
      parent,
      name: "PAC-3 MSE",
      childId: splitChildId("PAC-3 MSE", new Set([parent.id])),
      support: stated,
      reasons: ["stated"],
      catalog: [parent],
      at: AT,
    })!;

  it("takes the name off the parent and makes it a variant entry, writing no analyst verdict", () => {
    const { parent, child, marker } = split();
    expect(child.id).toBe("pac-3-mse-split");
    expect(parent.aliases).toEqual(["Patriot PAC-3"]);
    expect(parent.aliasClaims?.map((c) => c.alias)).toEqual(["Patriot PAC-3"]);
    // The figures stay where they are until their posts are read again.
    expect(parent.specs).toEqual(pac3().specs);
    const relation = variantClaim(child, "pac-3")!;
    expect(isRelationActive(relation)).toBe(true);
    expect(relation.review).toBeUndefined();
    expect(relation.auto?.sources).toBe(2);
    expect(child.splitAuto).toEqual(marker);
    expect(marker.took.aliases).toEqual([{ index: 1, value: "PAC-3 MSE" }]);
    expect(JSON.stringify([parent, child])).not.toMatch(/"by":"analyst"/);
  });

  it("split then undo leaves the parent byte-equal, and redirects the entry instead of deleting it", () => {
    const before = pac3();
    const { parent, child } = split(before);
    const back = unsplitDocs(child, parent, "gone", AT, 0)!;
    const strip = (d: Drone) => ({ ...d, updatedAt: "" });
    expect(strip(back.parent)).toEqual(strip(before));
    expect(back.child).toMatchObject({ mergedInto: "pac-3", mergedBy: "auto" });
    expect(isRelationActive(variantClaim(back.child, "pac-3")!)).toBe(false);
    expect(back.child.splitAuto).toMatchObject({ revokedAt: AT, flaps: 1, revokedReason: "gone" });
    // Nothing left to take back a second time.
    expect(unsplitDocs(back.child, back.parent, "again", AT)).toBeUndefined();
  });

  it("restores nothing twice", () => {
    const { parent, marker } = split();
    const once = restoreName(parent, marker.took);
    expect(restoreName(once, marker.took)).toEqual(once);
  });

  it("returns only on more evidence than it ever had, reusing the withdrawn entry", () => {
    const { parent, child } = split();
    const back = unsplitDocs(child, parent, "gone", AT)!;
    const past = back.child;
    const candidate = { parent: back.parent, claim: alias("PAC-3 MSE"), past };
    const later = Date.parse(AT) + 3 * 86_400_000;
    expect(splitGate(candidate, stated, later).pass).toBe(false);
    expect(splitGate(candidate, { ...stated, sources: 3 }, later).pass).toBe(true);
    const again = splitDocs({
      parent: back.parent,
      name: "PAC-3 MSE",
      childId: past.id,
      existing: past,
      support: { ...stated, sources: 3 },
      reasons: ["stated again"],
      catalog: [back.parent, past],
      at: new Date(later).toISOString(),
    })!;
    expect(again.child.id).toBe(past.id);
    expect(again.child.mergedInto).toBeUndefined();
    expect(again.marker.flaps).toBe(1);
    expect(isRelationActive(variantClaim(again.child, "pac-3")!)).toBe(true);
  });

  it("an analyst merging the split back rejects it for good", () => {
    const { parent, child } = split();
    const merged = { ...child, mergedInto: "pac-3", mergedBy: "analyst" as const };
    expect(analystUndidSplit(merged, [parent, merged])).toBe(true);
    const settled = settleAnalystUndo(merged, AT);
    expect(settled.splitReview).toMatchObject({ verdict: "rejected", by: "analyst" });
    expect(isRelationActive(variantClaim(settled, "pac-3")!)).toBe(false);
    expect(analystUndidSplit(settled, [parent, settled])).toBe(false);
    expect(splitCandidates([pac3(), settled])).toEqual([]);
  });
});
