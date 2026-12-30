import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import type { RawDispatch } from "@/entities/dispatch/types";
import { SEED_DRONES } from "@/entities/drone/seed";
import type { Candidate, Drone } from "@/entities/drone/types";
import type { DispatchRepository } from "@/shared/contracts/repository";
import {
  DRONE_HINT,
  GATE_FINGERPRINT,
  GATE_VERSION,
  buildCatalogPattern,
  gateVerdict,
  setLearnedHints,
} from "@/shared/infra/ingest/ingest-relevance";
import type { PipelineDeps } from "@/shared/infra/ingest/pipeline";
import { processPending } from "@/shared/infra/ingest/process-pending";

/**
 * The gate against constructed texts, under a catalogue and a learned term of their own, so that
 * only code can change an answer. "kept", "dropped", or the learned term that alone kept it.
 */
const { cyrillic: _, ...base } = SEED_DRONES[0]!;
const system = (name: string, more: Partial<Drone> = {}): Drone => ({
  ...base,
  id: name,
  name,
  aliases: [],
  ...more,
});
const CATALOGUE = [
  system("Tor"),
  system("POWER"),
  system("Тритон"),
  system("Su-30SM2"),
  system("SCALP EG/Storm Shadow"),
  system("Zarya", { cyrillic: "Заря", aliases: ["K.9 (mod)"] }),
];
const LEARNED = "zorblax";

const KNOWN: readonly (readonly [text: string, verdict: string])[] = [
  // The gate's own words, whole and as parts of others.
  ["A drone hit the depot", "kept"],
  ["Дроны атаковали склад", "kept"],
  ["Безпілотники атакували завод", "kept"],
  ["Two EW systems were lost", "kept"],
  ["Сбит вражеский БЛА", "kept"],
  ["Працює ППО", "kept"],
  ["An uncrewed supply vehicle was tested", "kept"],
  ["The first autonomous surface vessel", "kept"],
  ["A Pantsir launcher burned out", "kept"],
  ["Мобильный комплекс «Булат»", "kept"],
  ["The Tor-M2 fired twice", "kept"],
  ["Two sUAS were shown", "kept"],
  ["A new budget was passed after a few hours", "dropped"],
  ["Курская область. Жителям выплатят компенсации", "dropped"],
  ["An ambulatory care centre reopened", "dropped"],
  ["The minister met his colleague on Tuesday", "dropped"],
  ["Tanks and artillery were moved to the border", "dropped"],
  ["A cruise missile struck the port", "dropped"],
  ["", "dropped"],
  // The catalogue's names.
  ["A Tor was seen near the bridge", "kept"],
  ["The history of the town", "dropped"],
  ["Power was cut in the city", "dropped"],
  ["The POWER launcher was shown", "kept"],
  ["The Triton can travel 60 km", "kept"],
  ["Показали новый Тритон", "kept"],
  ["Рідкісні Су-30СМ2 над морем", "kept"],
  ["A Su-30SM24 is no such aircraft", "dropped"],
  ["Britain will send more Storm Shadow", "kept"],
  ["Комплексы «Зарями» назвали", "kept"],
  ["The K.9 (mod) was shown", "kept"],
  ["The Kx9 mod was shown", "dropped"],
  // The learned term.
  ["The Zorblax appeared", LEARNED],
  ["Zorblaxes were ordered", LEARNED],
  ["The xzorblax appeared", "dropped"],
];

const RAISE =
  "The relevance gate no longer answers as its version says. Raise GATE_VERSION in " +
  "src/shared/infra/ingest/ingest-relevance.ts (the radar compares weeks only under one version), " +
  "then set the new answers here and GATE_FINGERPRINT to the value received.";

afterEach(() => setLearnedHints([]));

describe("the version of the relevance gate", () => {
  const answers = () => {
    setLearnedHints([LEARNED]);
    const names = buildCatalogPattern(CATALOGUE);
    return KNOWN.map(([text]) => {
      const v = gateVerdict(text, names);
      return [text, v.admittedBy ?? (v.relevant ? "kept" : "dropped")] as const;
    });
  };

  it("answers the known texts as it did when the version was set", () => {
    expect(answers(), RAISE).toEqual(KNOWN);
  });

  it("has the fingerprint stored beside it, which a new word in the gate changes as well", () => {
    // The version is in it, so raising the version without looking at the fingerprint fails too.
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([GATE_VERSION, DRONE_HINT.source, DRONE_HINT.flags, answers()]))
      .digest("hex")
      .slice(0, 16);
    expect(fingerprint, RAISE).toBe(GATE_FINGERPRINT);
  });
});

describe("the version on a post", () => {
  const post = (over: Partial<RawDispatch>): RawDispatch => ({
    id: "p",
    sourceId: "s",
    sourceName: "Source",
    externalId: "p",
    url: "https://example.com/p",
    text: "A drone was shown at the fair",
    createdAt: "2026-12-31T10:00:00Z",
    status: "pending",
    ...over,
  });
  const reads = {
    tier: 1 as const,
    label: "reads",
    extract: async () => ({
      specs: [],
      rfBands: [],
      aliases: [],
      operators: [],
      confidence: 0.5,
      rationale: "",
    }),
  };
  const fails = {
    ...reads,
    extract: async () => {
      throw new Error("Extraction produced an unexpected shape");
    },
  };
  const run = async (d: RawDispatch, extractor: typeof reads | typeof fails = reads) => {
    const dispatches = {
      list: () => [d],
      pending: () => (d.status === "pending" ? [d] : []),
      update: (_id: string, patch: Partial<RawDispatch>) => void Object.assign(d, patch),
    } as unknown as DispatchRepository;
    const deps = {
      drones: { list: () => [], get: () => undefined, upsert: () => {}, search: () => [] },
      candidates: {
        list: () => [] as Candidate[],
        add: () => {},
        update: () => {},
        remove: () => {},
      },
      tier1: extractor,
      tier2: extractor,
      escalationThreshold: 0,
      autoMergeThreshold: 0.85,
    } as unknown as PipelineDeps;
    await processPending(dispatches, deps, 1);
    return d;
  };

  it("is stamped whether the gate keeps the post or drops it", async () => {
    expect(await run(post({}))).toMatchObject({ status: "processed", gateVersion: GATE_VERSION });
    expect(await run(post({ text: "Nothing of the kind happened" }))).toMatchObject({
      status: "irrelevant",
      gateVersion: GATE_VERSION,
    });
  });

  it("is left as it was where the gate is not asked", async () => {
    const recovered = post({
      text: "The Zorblax appeared",
      gateVersion: "gate/0",
      relevanceCheck: {
        at: "2026-12-31T10:00:00Z",
        verdict: "yes",
        model: "m",
        recovered: { name: "Zorblax", quote: "The Zorblax" },
      },
    });
    expect(await run(recovered)).toMatchObject({ status: "processed", gateVersion: "gate/0" });
    const again = post({ reanalyze: true, droneIds: ["x"] });
    expect(await run(again)).toMatchObject({ status: "processed" });
    expect(again).not.toHaveProperty("gateVersion");
  });

  it("is not on a post that could not be read, which is judged again", async () => {
    expect(await run(post({}), fails)).not.toHaveProperty("gateVersion");
  });
});
