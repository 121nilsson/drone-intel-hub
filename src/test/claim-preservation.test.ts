import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { heldReviews, restoreReviews, specIdentity } from "@/entities/drone/claim-review";
import { summarizeCorrectionDecisions } from "@/entities/drone/correction-decisions";
import { normalizeQuantity } from "@/entities/normalization/units";
import {
  PermanentStoreError,
  type Collection,
  type CollectionMap,
  type GuardedDroneChange,
  type VersionedDoc,
} from "@/shared/contracts/store";
import {
  mergeDrones,
  moveSpecClaim,
  moveSpecClaimToSystem,
  reviewSpecClaim,
  undoSpecClaimToSystem,
} from "@/shared/infra/catalog-operations";
import { addManualSpecClaim, reviewCorrection } from "@/shared/infra/catalog/claims";
import type { CorrectionResponse } from "@/shared/contracts/catalog";
import { stageReanalysis } from "@/shared/infra/ingest/retraction";
import type { RawDispatch } from "@/entities/dispatch/types";
import {
  LocalCandidateRepository,
  LocalDroneRepository,
} from "@/shared/infra/storage/local-repository";
import { LocalStorageStore } from "@/shared/infra/storage/local-store";
import { browserDroneLock } from "./fixtures/browser-drone-lock";

const AT = "2026-10-21T00:00:00.000Z";
const LATER = "2026-10-22T00:00:00.000Z";
const refusal = new PermanentStoreError("Injected write failure");

function claim(id: string, fields: Partial<SpecClaim> = {}): SpecClaim {
  return {
    id,
    value: 10,
    source: "Same feed",
    date: AT,
    evidence: "Excerpt " + id,
    sourceUnit: "km",
    sourceUnitBasis: "quote",
    lineage: { promptVersion: "fixture", ruleIds: ["r1"] },
    ...fields,
  };
}

function attribute(
  key: string,
  label: string,
  semantic: string,
  claims: SpecClaim[] = [],
): SpecAttribute {
  return { key, label, semantic, claims, discoveredBy: "ai" };
}

const range = (...claims: SpecClaim[]) => attribute("range", "Range", "range.max", claims);
const speed = (...claims: SpecClaim[]) => attribute("speed", "Speed", "speed.max", claims);
const cruise = (...claims: SpecClaim[]) =>
  attribute("speed", "Cruise speed", "speed.cruise", claims);

function drone(id: string, specs: SpecAttribute[]): Drone {
  return {
    id,
    name: id,
    aliases: [],
    domain: "Air",
    origin: "SE",
    operators: [],
    propulsion: "Unknown",
    summary: "",
    specs,
    rf: [],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: AT,
    updatedAt: AT,
  };
}

class FaultStore extends LocalStorageStore {
  constructor() {
    super(browserDroneLock());
  }

  onPut: ((doc: Drone) => Promise<void> | void) | undefined;
  afterPut?: (doc: Drone) => void;
  onRemove: ((id: string) => Promise<void> | void) | undefined;
  afterRemove?: (id: string) => void;

  override get guardedDroneChange() {
    const apply = super.guardedDroneChange!;
    return async (change: GuardedDroneChange) => {
      if (change.replacement) {
        await this.onPut?.(change.replacement);
        const rev = await apply(change);
        this.afterPut?.(change.replacement);
        return rev;
      }
      const id = change.current.doc.id;
      await this.onRemove?.(id);
      const rev = await apply(change);
      this.afterRemove?.(id);
      return rev;
    };
  }

  override async put<C extends Collection>(c: C, doc: CollectionMap[C], rev: number | null) {
    if (c === "drones") await this.onPut?.(doc as Drone);
    const saved = await super.put(c, doc, rev);
    if (c === "drones") this.afterPut?.(doc as Drone);
    return saved;
  }

  async concurrentEdit(id: string, apply: (doc: Drone) => Drone) {
    const row = (await this.load("drones"))!.find(({ doc }) => doc.id === id)!;
    await super.put("drones", apply(row.doc), row.rev);
  }

  override async remove<C extends Collection>(
    c: C,
    id: string,
    expected?: VersionedDoc<CollectionMap[C]>,
  ) {
    if (c === "drones") await this.onRemove?.(id);
    await super.remove(c, id, expected);
    if (c === "drones") this.afterRemove?.(id);
  }
}

async function setup(...seed: Drone[]) {
  const store = new FaultStore();
  await store.seed("drones", seed);
  const drones = new LocalDroneRepository();
  const candidates = new LocalCandidateRepository();
  await drones.attach(store);
  await candidates.attach(store);
  return {
    store,
    drones,
    candidates,
    stored: async (id: string) =>
      (await store.load("drones"))!.find(({ doc }) => doc.id === id)?.doc,
  };
}

beforeEach(() => localStorage.clear());

describe("confirmed correction decisions", () => {
  const proposal = {
    kind: "unit",
    basis: "bounds",
    value: 20,
    unit: "km",
    factor: 0.001,
    applied: false,
    at: AT,
  } as const;
  const flagged = (id: string) => claim(id, { autoCorrection: proposal });
  const accept = { outcome: "accept_proposal", sourceChecked: true } as const;
  const decide = (
    deps: Parameters<typeof reviewCorrection>[4],
    original: SpecClaim,
    response: CorrectionResponse = accept,
    droneId = "system",
  ) => reviewCorrection(droneId, "range", original, response, deps, specIdentity(range()), LATER);

  it("persists four distinct outcomes and counts exact replacement agreement separately", async () => {
    const keep = flagged("keep");
    const reject = claim("reject", {
      autoCorrection: { kind: "implausible", basis: "bounds", applied: false, at: AT },
    });
    const exact = flagged("exact");
    const other = flagged("other");
    const uncomparable = flagged("uncomparable");
    const legacy = claim("legacy", {
      autoCorrection: proposal,
      review: { by: "analyst", at: AT, verdict: "confirmed" },
    });
    const deps = await setup(
      drone("system", [range(keep, reject, exact, other, uncomparable, legacy)]),
    );
    await decide(deps, keep, { outcome: "confirm_original" });
    await decide(deps, reject, { outcome: "reject_without_replacement" });
    await decide(deps, exact);
    await decide(deps, other, { outcome: "enter_replacement", value: "30 km" });
    await decide(deps, uncomparable, { outcome: "enter_replacement", value: "15 to 25 km" });
    const saved = (await deps.stored("system"))!;
    const [confirmed, rejected, corrected, alternate, , , replacement] = saved.specs[0]!.claims;
    expect(confirmed!.review).toMatchObject({
      verdict: "confirmed",
      correctionDecision: { outcome: "confirm_original" },
    });
    expect(rejected!.review?.correctionDecision).toEqual({
      version: 1,
      outcome: "reject_without_replacement",
      original: { droneId: "system", claimId: "reject", placement: specIdentity(range()) },
      proposal: reject.autoCorrection,
    });
    expect(corrected!.review).toMatchObject({
      at: LATER,
      verdict: "rejected",
      correctionDecision: {
        proposal,
        outcome: "accept_proposal",
        replacement: { id: replacement!.id, value: 20, unit: "km" },
        sourceChecked: true,
      },
    });
    expect(alternate!.review?.correctionDecision).not.toHaveProperty("sourceChecked");
    expect(summarizeCorrectionDecisions([saved])).toMatchObject({
      decisions: 5,
      flagAgreed: 4,
      proposalsJudged: 4,
      accepted: 1,
      rejectedWithoutReplacement: 1,
      alternatives: 2,
      comparable: 2,
      exactMatches: 1,
      unknownComparison: 1,
      sourceChecked: 1,
      legacy: 1,
    });
  });

  it.each([
    ["15 to 25 km", "35 to 45 km", { qualifier: "range", min: 15, max: 25 }],
    ["less than 25 km", "up to 25 km", { qualifier: "less_than", max: 25 }],
  ])(
    "excludes a source-checked replacement when %s changes to %s",
    async (value, changed, span) => {
      const original = flagged("original");
      const deps = await setup(drone("system", [range(original)]));
      await decide(deps, original, { outcome: "enter_replacement", value, sourceChecked: true });
      const saved = (await deps.stored("system"))!;
      const [reviewed, replacement] = saved.specs[0]!.claims;
      expect(summarizeCorrectionDecisions([saved])).toMatchObject({
        decisions: 1,
        sourceChecked: 1,
        comparable: 0,
        unknownComparison: 1,
      });

      await deps.store.concurrentEdit("system", (doc) => ({
        ...doc,
        specs: [
          range(reviewed!, {
            ...replacement!,
            value: changed,
            raw: changed,
            normalized: normalizeQuantity(changed)!,
          }),
        ],
      }));
      expect(summarizeCorrectionDecisions([(await deps.stored("system"))!])).toMatchObject({
        stale: 1,
        decisions: 0,
        sourceChecked: 0,
      });
      expect(reviewed!.review?.correctionDecision?.replacement).toEqual({
        id: replacement!.id,
        unit: "km",
        range: span,
      });
    },
  );

  it("refuses a stale or ambiguous original, an implausibility-only acceptance and invalid input", async () => {
    const original = flagged("original");
    const implausible = claim("flag", {
      autoCorrection: { kind: "implausible", basis: "bounds", applied: false, at: AT },
    });
    const deps = await setup(
      drone("system", [range(original, implausible)]),
      drone("duplicate", [range(original), speed(original)]),
      drone("placement", [range(original), range()]),
    );
    const write = vi.spyOn(deps.store, "put");
    await expect(
      decide(deps, { ...original, autoCorrection: { ...proposal, value: 25 } }),
    ).rejects.toThrow(/changed/);
    await expect(decide(deps, flagged("absent"))).rejects.toThrow(/changed/);
    await expect(decide(deps, original, accept, "duplicate")).rejects.toThrow(/more than one/);
    await expect(decide(deps, original, accept, "placement")).rejects.toThrow(/more than one/);
    await expect(decide(deps, implausible)).rejects.toThrow(/replacement figure/);
    for (const value of ["", "not a number", "20 seconds"])
      await expect(decide(deps, original, { outcome: "enter_replacement", value })).rejects.toThrow(
        /replacement figure/,
      );
    expect(write).not.toHaveBeenCalled();
  });

  it("rechecks the proposal on a write conflict", async () => {
    const original = flagged("original");
    const changed = { ...original, autoCorrection: { ...proposal, value: 30 } };
    const deps = await setup(drone("system", [range(original)]));
    deps.store.onPut = async () => {
      deps.store.onPut = undefined;
      await deps.store.concurrentEdit("system", (doc) => ({ ...doc, specs: [range(changed)] }));
    };
    await expect(decide(deps, original)).rejects.toThrow(/changed/);
    expect((await deps.stored("system"))?.specs[0]?.claims).toEqual([changed]);
  });

  it("persists the verdict, decision and replacement together through failures and repeated submission", async () => {
    const original = flagged("original");
    const deps = await setup(drone("system", [range(original)]));
    deps.store.onPut = () => {
      throw refusal;
    };
    await expect(decide(deps, original)).rejects.toThrow(/Injected/);
    expect((await deps.stored("system"))?.specs[0]?.claims).toEqual([original]);
    expect(deps.drones.get("system")?.specs[0]?.claims).toEqual([original]);
    deps.store.onPut = undefined;
    deps.store.afterPut = () => {
      throw refusal;
    };
    const saved = await decide(deps, original);
    const write = vi.spyOn(deps.store, "put");
    await expect(decide(deps, original)).resolves.toEqual(saved);
    await expect(decide(deps, original, { outcome: "confirm_original" })).rejects.toThrow(
      /changed/,
    );
    expect(write).not.toHaveBeenCalled();
    expect((await deps.stored("system"))?.specs[0]?.claims).toHaveLength(2);
  });

  it("excludes edited, cleared, missing and ambiguous links without deleting the analyst reading", async () => {
    const original = flagged("original");
    const deps = await setup(drone("system", [range(original)]));
    const saved = await decide(deps, original);
    const spec = saved.specs[0]!;
    const [reviewed, replacement] = spec.claims;
    expect(summarizeCorrectionDecisions([{ ...saved, specs: [range(reviewed!)] }]).missing).toBe(1);
    expect(
      summarizeCorrectionDecisions([
        { ...saved, specs: [range(reviewed!, replacement!, replacement!)] },
      ]).ambiguous,
    ).toBe(1);
    await reviewSpecClaim("system", "range", replacement!, null, deps, LATER);
    expect(summarizeCorrectionDecisions(deps.drones.list()).stale).toBe(1);
    const edited = await reviewSpecClaim(
      "system",
      "range",
      reviewed!,
      { verdict: "confirmed" },
      deps,
      LATER,
    );
    expect(edited.specs[0]?.claims[0]?.review?.correctionDecision).toBeUndefined();
    const cleared = await reviewSpecClaim(
      "system",
      "range",
      edited.specs[0]!.claims[0]!,
      null,
      deps,
      LATER,
    );
    expect(cleared.specs[0]?.claims.map((c) => c.id)).toEqual([original.id, replacement!.id]);
    expect(summarizeCorrectionDecisions(deps.drones.list()).decisions).toBe(0);
    await expect(decide(deps, original)).rejects.toThrow(/changed/);
    const fresh = await decide(deps, cleared.specs[0]!.claims[0]!, { outcome: "confirm_original" });
    expect(fresh.specs[0]?.claims.map((c) => c.id)).toEqual([original.id, replacement!.id]);
    expect(summarizeCorrectionDecisions([fresh])).toMatchObject({ decisions: 1, flagAgreed: 0 });
  });

  it("does not count the decision after a move, merge to another entry, or re-extraction", async () => {
    const moved = flagged("moved");
    const donor = flagged("donor");
    const deps = await setup(
      drone("system", [range(moved), speed()]),
      drone("donor", [range(donor)]),
      drone("retained", [range()]),
    );
    const saved = await decide(deps, moved);
    const held = heldReviews(saved, (c) => c.id === moved.id);
    const reextracted = restoreReviews(
      drone("system", [range({ ...moved, id: "new" })]),
      held,
      () => true,
    );
    expect(reextracted.specs[0]?.claims[0]?.review).toEqual({
      verdict: "rejected",
      issue: "unit",
      by: "analyst",
      at: LATER,
    });
    const movedDoc = await moveSpecClaim(
      "system",
      "range",
      saved.specs[0]!.claims[0]!,
      "speed",
      "",
      deps,
      LATER,
    );
    expect(summarizeCorrectionDecisions([movedDoc]).decisions).toBe(0);
    expect(movedDoc.specs[1]?.claims[0]?.review?.correctionDecision).toBeUndefined();
    const donorDoc = await decide(deps, donor, accept, "donor");
    const merged = (await mergeDrones("retained", "donor", deps))!;
    expect(merged.specs[0]?.claims).toEqual(donorDoc.specs[0]?.claims);
    expect(summarizeCorrectionDecisions([merged])).toMatchObject({ decisions: 0, stale: 1 });
  });
});

describe("catalog claim preservation with committed writes", () => {
  it("refuses a cross-document operation before copying when the storage cannot guard both entries", async () => {
    const reading = claim("m");
    const source = drone("source", [range(reading)]);
    const target = drone("target", [speed()]);
    const store = new LocalStorageStore(browserDroneLock());
    vi.spyOn(store, "guardedDroneChange", "get").mockReturnValue(undefined);
    await store.seed("drones", [source, target]);
    const drones = new LocalDroneRepository();
    const candidates = new LocalCandidateRepository();
    await drones.attach(store);
    const write = vi.spyOn(store, "put");
    await expect(mergeDrones("source", "target", { drones, candidates })).rejects.toThrow(
      /cannot safely change/,
    );
    await expect(
      moveSpecClaimToSystem("source", "range", reading, "target", "speed", "", { drones }, AT),
    ).rejects.toThrow(/cannot safely change/);
    expect(write).not.toHaveBeenCalled();
    expect((await store.load("drones"))?.map(({ doc }) => doc)).toEqual([source, target]);
  });

  it("keeps all occurrences and metadata, including equal values and different meanings under one key", async () => {
    const a = claim("a", { review: { verdict: "confirmed", by: "analyst", at: AT } });
    const b = claim("b", {
      review: { verdict: "rejected", issue: "value", by: "analyst", at: AT },
    });
    const c = claim("c");
    const { stored, ...deps } = await setup(
      drone("keep", [
        speed(a),
        cruise(c),
        attribute("max_speed", "Maximum speed", "speed.max", [claim("d")]),
      ]),
      drone("donor", [range(b), cruise(claim("e"))]),
    );
    await mergeDrones("keep", "donor", deps);
    const result = await stored("keep");
    expect(result?.specs.map(({ semantic, claims }) => [semantic, claims])).toEqual([
      ["speed.max", [a]],
      ["speed.cruise", [c, claim("e")]],
      ["speed.max", [claim("d")]],
      ["range.max", [b]],
    ]);
    expect(await stored("donor")).toBeUndefined();
  });

  it("keeps distinct UUIDs sharing value and source, and refuses conflicting repeated IDs", async () => {
    const yes = claim("yes", { review: { verdict: "confirmed", by: "analyst", at: AT } });
    const no = claim("no", {
      review: { verdict: "rejected", issue: "unit", by: "analyst", at: AT },
    });
    const { stored, store, ...deps } = await setup(
      drone("keep", [range(yes)]),
      drone("donor", [range(no)]),
      drone("conflict", [range({ ...yes, review: no.review! })]),
    );
    await mergeDrones("keep", "donor", deps);
    expect((await stored("keep"))?.specs[0]?.claims).toEqual([yes, no]);
    const writes = vi.spyOn(store, "put");
    await expect(mergeDrones("keep", "conflict", deps)).rejects.toThrow(/same claim ID/i);
    expect(writes).not.toHaveBeenCalled();
    expect((await stored("conflict"))?.specs[0]?.claims[0]?.review).toEqual(no.review);
  });

  it("refuses a donor placement compatible with multiple retained rows", async () => {
    const { store, ...deps } = await setup(
      drone("keep", [
        speed(claim("a")),
        attribute("max_speed", "Maximum speed", "speed.max", [claim("b")]),
      ]),
      drone("donor", [speed(claim("c"))]),
    );
    const writes = vi.spyOn(store, "put");
    await expect(mergeDrones("keep", "donor", deps)).rejects.toThrow(/several retained rows/);
    expect(writes).not.toHaveBeenCalled();
  });

  it("does not delete the donor or change a reference when the retained write fails", async () => {
    const other = { ...drone("other", []), counterpartIds: ["donor"] };
    const { store, stored, ...deps } = await setup(
      drone("keep", [range(claim("a"))]),
      drone("donor", [range(claim("b"))]),
      other,
    );
    store.onPut = () => {
      throw refusal;
    };
    const deletion = vi.spyOn(store, "remove");
    await expect(mergeDrones("keep", "donor", deps)).rejects.toThrow(/Injected/);
    await deps.drones.flush();
    expect(deletion).not.toHaveBeenCalled();
    expect((await stored("keep"))?.specs[0]?.claims).toEqual([claim("a")]);
    expect((await stored("donor"))?.specs[0]?.claims).toEqual([claim("b")]);
    expect((await stored("other"))?.counterpartIds).toEqual(["donor"]);
  });

  it("guards donor removal and retries a partial merge without copying claims twice", async () => {
    const { store, stored, ...deps } = await setup(
      drone("keep", [range(claim("a"))]),
      drone("donor", [range(claim("b"))]),
    );
    store.onRemove = async (id) => {
      store.onRemove = undefined;
      await store.concurrentEdit(id, (doc) => ({ ...doc, specs: [range(claim("b"), claim("c"))] }));
    };
    await expect(mergeDrones("keep", "donor", deps)).rejects.toThrow(/Donor removal/);
    expect((await stored("donor"))?.specs[0]?.claims).toEqual([claim("b"), claim("c")]);
    expect((await stored("keep"))?.specs[0]?.claims).toEqual([claim("a"), claim("b")]);
    await mergeDrones("keep", "donor", deps);
    expect(await stored("donor")).toBeUndefined();
    expect((await stored("keep"))?.specs[0]?.claims).toEqual([claim("a"), claim("b"), claim("c")]);
  });

  it("keeps the donor and its external links if the retained copy disappears just before deletion", async () => {
    const donor = drone("donor", [range(claim("b"))]);
    const linked = { ...drone("linked", []), counterpartIds: ["donor"] };
    const { store, stored, ...deps } = await setup(
      drone("keep", [range(claim("a"))]),
      donor,
      linked,
    );
    store.onRemove = async (id) => {
      if (id !== "donor") return;
      expect((await stored("keep"))?.specs[0]?.claims.map((c) => c.id)).toEqual(["a", "b"]);
      await store.remove("drones", "keep");
    };
    await expect(mergeDrones("keep", "donor", deps)).rejects.toThrow(/Donor removal/);
    expect(await stored("keep")).toBeUndefined();
    expect(await stored("donor")).toEqual(donor);
    expect((await stored("linked"))?.counterpartIds).toEqual(["donor"]);
  });

  it("preserves an analyst verdict added in a retained-write revision conflict", async () => {
    const savedReview = { verdict: "confirmed", by: "analyst", at: LATER } as const;
    const { store, stored, ...deps } = await setup(
      drone("keep", [range(claim("a"))]),
      drone("donor", [range(claim("b"))]),
    );
    store.onPut = async () => {
      store.onPut = undefined;
      await store.concurrentEdit("keep", (doc) => ({
        ...doc,
        specs: [range(claim("a", { review: savedReview }))],
      }));
    };
    await mergeDrones("keep", "donor", deps);
    expect((await stored("keep"))?.specs[0]?.claims).toEqual([
      claim("a", { review: savedReview }),
      claim("b"),
    ]);
  });

  it("leaves the original reanalysis contribution in storage if publishing the replacement fails", async () => {
    const original = claim("old", {
      sourceId: "post",
      review: { verdict: "rejected", issue: "unit", by: "analyst", at: AT },
    });
    const unrelated = claim("independent");
    const { store, stored, drones } = await setup(
      drone("system", [speed(original), cruise(unrelated)]),
    );
    const dispatch = {
      id: "post",
      sourceName: "Fixture",
      url: "https://example.com/post",
    } as RawDispatch;
    const staged = stageReanalysis(dispatch, drones);
    const replacement = claim("replacement", { sourceId: "post" });
    const apply = (fresh: Drone) => ({ ...fresh, specs: [speed(replacement), ...fresh.specs] });
    staged.drones.upsert(apply(staged.drones.get("system")!), apply);
    store.onPut = () => {
      throw refusal;
    };
    await expect(staged.commit()).rejects.toThrow(/Injected/);
    expect((await stored("system"))?.specs.map((s) => s.claims)).toEqual([[original], [unrelated]]);
    store.onPut = undefined;
    await staged.commit();
    expect((await stored("system"))?.specs.map((s) => s.claims)).toEqual([
      [{ ...replacement, review: original.review }],
      [unrelated],
    ]);
  });

  it("defers a two-document rerun before a first write can retire an unreproduced reviewed claim", async () => {
    const old = claim("old", {
      sourceId: "post",
      review: { verdict: "confirmed", by: "analyst", at: AT },
    });
    const a = drone("first", [range(old)]);
    const b = drone("second", [speed(claim("other"))]);
    const { store, stored, drones } = await setup(a, b);
    const dispatch = {
      id: "post",
      sourceName: "Fixture",
      url: "https://example.com/post",
    } as RawDispatch;
    const staged = stageReanalysis(dispatch, drones);
    const replace = (fresh: Drone) => ({ ...fresh, specs: [...fresh.specs, speed(claim("new"))] });
    staged.drones.upsert(replace(staged.drones.get(a.id)!), replace);
    staged.drones.upsert(replace(staged.drones.get(b.id)!), replace);
    // At the reviewed HEAD the first document would have committed before this fault.
    const writes = vi.fn((doc: Drone) => {
      if (doc.id === b.id) throw refusal;
    });
    store.onPut = writes;
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(staged.commit()).rejects.toThrow(/multiple catalog entries/i);
      expect(await stored(a.id)).toEqual(a);
      expect(await stored(b.id)).toEqual(b);
    }
    expect(writes).not.toHaveBeenCalled();
  });

  it("recognizes committed writes and deletes when their acknowledgements are lost", async () => {
    const { store, stored, ...deps } = await setup(
      drone("keep", [range(claim("a"))]),
      drone("donor", [range(claim("b"))]),
    );
    store.afterPut = () => {
      throw refusal;
    };
    store.afterRemove = () => {
      throw refusal;
    };
    await expect(mergeDrones("keep", "donor", deps)).resolves.toMatchObject({ id: "keep" });
    expect(await stored("donor")).toBeUndefined();
    expect((await stored("keep"))?.specs[0]?.claims).toEqual([claim("a"), claim("b")]);
  });

  it("resolves a source in the second same-key row and refuses duplicate UUIDs or an ambiguous destination", async () => {
    const reading = claim("m");
    const { store, stored, ...deps } = await setup(
      drone("source", [speed(claim("other")), cruise(reading), range()]),
      drone("bad-source", [range(reading), speed(reading)]),
      drone("bad-target", [speed(), cruise()]),
    );
    await moveSpecClaim("source", "speed", reading, "range", "", deps, AT);
    expect((await stored("source"))?.specs[1]?.claims[0]).toMatchObject({
      id: "m",
      evidence: reading.evidence,
      review: { issue: "attribute", movedTo: "range" },
    });
    const writes = vi.spyOn(store, "put");
    await expect(
      reviewSpecClaim("bad-source", "range", reading, { verdict: "confirmed" }, deps, AT),
    ).rejects.toThrow(/more than one/);
    await expect(
      moveSpecClaimToSystem("bad-source", "range", reading, "bad-target", "speed", "", deps, AT),
    ).rejects.toThrow(/more than one/);
    await expect(
      moveSpecClaimToSystem("source", "speed", claim("other"), "bad-target", "speed", "", deps, AT),
    ).rejects.toThrow(/more than one/);
    expect(writes).not.toHaveBeenCalled();
  });

  it("puts corrected and manual claims on the chosen row and rejects a stale manual selection", async () => {
    const input = claim("input");
    const { store, stored, ...deps } = await setup(drone("system", [speed(), cruise(input)]));
    await reviewSpecClaim(
      "system",
      "speed",
      input,
      { verdict: "rejected", issue: "unit", correctValue: "30 km/h" },
      deps,
      AT,
    );
    await addManualSpecClaim("system", cruise(claim("manual")), true, deps);
    expect((await stored("system"))?.specs[0]?.claims).toHaveLength(0);
    expect((await stored("system"))?.specs[1]?.claims).toHaveLength(3);
    await store.concurrentEdit("system", (doc) => ({
      ...doc,
      specs: [doc.specs[0]!, { ...doc.specs[1]!, label: "Edited" }],
    }));
    await expect(addManualSpecClaim("system", cruise(claim("stale")), true, deps)).rejects.toThrow(
      /changed/,
    );
    expect(
      (await stored("system"))?.specs.flatMap((s) => s.claims).some((c) => c.id === "stale"),
    ).toBe(false);
  });

  it("rechecks a destination made ambiguous during revision replay before editing the source", async () => {
    const original = claim("source-claim");
    const { store, stored, ...deps } = await setup(
      drone("source", [range(original)]),
      drone("target", [speed()]),
    );
    store.onPut = async () => {
      store.onPut = undefined;
      await store.concurrentEdit("target", (doc) => ({ ...doc, specs: [speed(), cruise()] }));
    };
    await expect(
      moveSpecClaimToSystem("source", "range", original, "target", "speed", "", deps, AT),
    ).rejects.toThrow(/more than one/);
    expect((await stored("source"))?.specs[0]?.claims).toEqual([original]);
    expect((await stored("target"))?.specs.map((s) => s.claims)).toEqual([[], []]);
  });

  it("checks persistence at each move and undo step, and safely retries partial completion", async () => {
    const original = claim("source-claim");
    const { store, stored, ...deps } = await setup(
      drone("source", [range(original)]),
      drone("target", [speed()]),
    );
    const move = (at = AT) =>
      moveSpecClaimToSystem("source", "range", original, "target", "speed", "", deps, at);
    store.onPut = (doc) => {
      if (doc.id === "target") throw refusal;
    };
    await expect(move()).rejects.toThrow(/Injected/);
    expect((await stored("source"))?.specs[0]?.claims).toEqual([original]);
    store.onPut = (doc) => {
      if (doc.id === "source") throw refusal;
    };
    await expect(move()).rejects.toThrow(/destination copy was saved/i);
    expect((await stored("source"))?.specs[0]?.claims).toEqual([original]);
    expect((await stored("target"))?.specs[0]?.claims).toHaveLength(1);
    store.onPut = undefined;
    const source = await move(LATER);
    const moved = source.specs[0]!.claims[0]!;
    expect(moved.review).toMatchObject({ at: AT, movedToDroneId: "target" });
    expect((await stored("target"))?.specs[0]?.claims).toHaveLength(1);

    const undo = () => undoSpecClaimToSystem("source", "range", moved, deps, LATER);
    store.onPut = (doc) => {
      if (doc.id === "source") throw refusal;
    };
    await expect(undo()).rejects.toThrow(/Injected/);
    expect((await stored("target"))?.specs[0]?.claims).toHaveLength(1);
    store.onPut = (doc) => {
      if (doc.id === "target") throw refusal;
    };
    await expect(undo()).rejects.toThrow(/source verdict was cleared/i);
    expect((await stored("source"))?.specs[0]?.claims).toEqual([original]);
    expect((await stored("target"))?.specs[0]?.claims).toHaveLength(1);
    store.onPut = undefined;
    await undo();
    expect((await stored("target"))?.specs[0]?.claims).toEqual([]);
  });

  it("does not reject the source if another writer removes the filed copy at the guarded move", async () => {
    const original = claim("source-claim");
    const { store, stored, ...deps } = await setup(
      drone("source", [range(original)]),
      drone("target", [speed()]),
    );
    store.onPut = async (doc) => {
      if (doc.id !== "source") return;
      expect((await stored("target"))?.specs[0]?.claims).toHaveLength(1);
      await store.concurrentEdit("target", (doc) => ({ ...doc, specs: [speed()] }));
    };
    const move = () =>
      moveSpecClaimToSystem("source", "range", original, "target", "speed", "", deps, AT);
    await expect(move()).rejects.toThrow(/source verdict could not be confirmed/i);
    expect((await stored("source"))?.specs[0]?.claims).toEqual([original]);
    expect((await stored("target"))?.specs[0]?.claims).toEqual([]);
    store.onPut = undefined;
    await move();
    expect((await stored("source"))?.specs[0]?.claims[0]?.review?.verdict).toBe("rejected");
    expect((await stored("target"))?.specs[0]?.claims).toHaveLength(1);
  });

  it("does not remove the filed copy if a concurrent verdict rejects the restored source at the guarded undo", async () => {
    const original = claim("source-claim");
    const { store, stored, ...deps } = await setup(
      drone("source", [range(original)]),
      drone("target", [speed()]),
    );
    const source = await moveSpecClaimToSystem(
      "source",
      "range",
      original,
      "target",
      "speed",
      "",
      deps,
      AT,
    );
    const moved = source.specs[0]!.claims[0]!;
    const savedCopy = (await stored("target"))!.specs[0]!.claims[0]!;
    const laterVerdict = { verdict: "rejected", issue: "value", by: "analyst", at: LATER } as const;
    store.onPut = async (doc) => {
      if (doc.id !== "target") return;
      expect((await stored("source"))?.specs[0]?.claims).toEqual([original]);
      await store.concurrentEdit("source", (doc) => ({
        ...doc,
        specs: [range({ ...original, review: laterVerdict })],
      }));
    };
    await expect(undoSpecClaimToSystem("source", "range", moved, deps, LATER)).rejects.toThrow(
      /Removal of the filed copy could not be confirmed/i,
    );
    expect((await stored("source"))?.specs[0]?.claims[0]?.review).toEqual(laterVerdict);
    expect((await stored("target"))?.specs[0]?.claims).toEqual([savedCopy]);
  });

  it("keeps a later analyst verdict if an earlier undo is retried", async () => {
    const original = claim("source-claim");
    const { store, stored, ...deps } = await setup(
      drone("source", [range(original)]),
      drone("target", [speed()]),
    );
    const source = await moveSpecClaimToSystem(
      "source",
      "range",
      original,
      "target",
      "speed",
      "",
      deps,
      AT,
    );
    const moved = source.specs[0]!.claims[0]!;
    const undo = () => undoSpecClaimToSystem("source", "range", moved, deps, LATER);
    store.onPut = (doc) => {
      if (doc.id === "target") throw refusal;
    };
    await expect(undo()).rejects.toThrow(/source verdict was cleared/i);
    store.onPut = undefined;
    const changed = { verdict: "rejected", issue: "value", at: LATER, by: "analyst" } as const;
    await store.concurrentEdit("target", (doc) => ({
      ...doc,
      specs: [speed({ ...doc.specs[0]!.claims[0]!, review: changed })],
    }));
    await expect(undo()).rejects.toThrow(/more than one/);
    expect((await stored("target"))?.specs[0]?.claims[0]?.review).toEqual(changed);
  });

  it("refuses an undo with two filed copies and preserves both records and the source verdict", async () => {
    const original = claim("source-claim");
    const { store, stored, ...deps } = await setup(
      drone("source", [range(original)]),
      drone("target", [speed()]),
    );
    const source = await moveSpecClaimToSystem(
      "source",
      "range",
      original,
      "target",
      "speed",
      "",
      deps,
      AT,
    );
    const moved = source.specs[0]!.claims[0]!;
    await store.concurrentEdit("target", (doc) => {
      const copy = doc.specs[0]!.claims[0]!;
      return { ...doc, specs: [speed(copy, { ...copy, id: "another-copy" })] };
    });
    const writes = vi.spyOn(store, "put");
    await expect(undoSpecClaimToSystem("source", "range", moved, deps, LATER)).rejects.toThrow(
      /more than one/,
    );
    expect(writes).not.toHaveBeenCalled();
    expect((await stored("source"))?.specs[0]?.claims[0]).toEqual(moved);
    expect((await stored("target"))?.specs[0]?.claims).toHaveLength(2);
  });
});
