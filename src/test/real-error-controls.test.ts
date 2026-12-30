import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  planRealErrors,
  REAL_ERROR_ENOUGH,
  REAL_ERROR_KINDS,
  realErrorQuestion,
  summarizeRealErrors,
  type RealErrorKind,
} from "@/entities/drone/real-error-controls";
import { errorRateUpperBound } from "@/entities/drone/audit";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { controlCandidates, type ControlCandidate } from "@/entities/drone/verifier-controls";

const claim = (raw: string, value: number, evidence: string, over = {}): SpecClaim =>
  ({
    id: `${raw}|${evidence}`,
    value,
    raw,
    source: "Reuters",
    sourceId: "p1",
    date: "2026-11-01",
    evidence,
    verification: { state: "verified", checks: [{ kind: "unit_dimension", verdict: "pass" }] },
    ...over,
  }) as unknown as SpecClaim;

const spec = (key: string, label: string, unit: string, ...claims: SpecClaim[]): SpecAttribute =>
  ({ key, label, unit, discoveredBy: "ai", claims }) as SpecAttribute;

const system = (name: string, specs: SpecAttribute[] = [], over: Partial<Drone> = {}): Drone =>
  ({
    id: name.toLowerCase(),
    name,
    aliases: [],
    domain: "Air",
    specs,
    ...over,
  }) as unknown as Drone;

/** The control a system's first claim gives on `text`, with `others` in the catalogue. */
const ask = (kind: RealErrorKind, text: string, own: Drone, others: Drone[] = []) => {
  const [c] = controlCandidates([own], new Set(), new Map([["p1", text]]));
  return realErrorQuestion(kind, c!, text, [own, ...others]);
};

const ranged = (quote: string, over = {}) =>
  system("Bober", [spec("range", "Range", "km", claim("800 km", 800, quote))], over);

describe("a figure asked about as another measure", () => {
  it("asks a stated range as the detection range", () => {
    const text = "The Bober has a range of 800 km, the maker says.";
    expect(ask("wrong_attribute", text, ranged("a range of 800 km"))).toMatchObject({
      attribute: "Detection range",
      value: "800 km",
      family: "range",
      text,
    });
  });

  it("is not built when the post may state the asked measure too", () => {
    const text = "The Bober has a range of 800 km. Its radar sees far.";
    expect(ask("wrong_attribute", text, ranged("a range of 800 km"))).toBeUndefined();
  });

  it("is built beside that measure when the post gives it another figure", () => {
    const text = "The Bober flies at a top speed of 200 km/h and cruises at 120 km/h.";
    const top = spec(
      "max_speed",
      "Maximum speed",
      "km/h",
      claim("200 km/h", 200, "top speed of 200 km/h"),
    );
    const cruise = (n: number) =>
      spec("cruise_speed", "Cruise speed", "km/h", claim(`${n} km/h`, n, `cruises at ${n} km/h`));
    expect(ask("wrong_attribute", text, system("Bober", [top, cruise(120)]))).toMatchObject({
      attribute: "Cruise speed",
      value: "200 km/h",
    });
    // Filed under both: whichever is wrong, the answer is not known.
    expect(ask("wrong_attribute", text, system("Bober", [top, cruise(200)]))).toBeUndefined();
  });

  it("needs the figure once in the post, and the quote to speak of the claim's own measure", () => {
    const twice = "The Bober has a range of 800 km. It was found 800 km away.";
    expect(ask("wrong_attribute", twice, ranged("a range of 800 km"))).toBeUndefined();
    const silent = "The Bober went 800 km.";
    expect(ask("wrong_attribute", silent, ranged("The Bober went 800 km"))).toBeUndefined();
  });

  it("reads the claim's own measure where the figure stands, not elsewhere in the quote", () => {
    const quote = "flies at 180 km/h and has a maximum range of 900 km";
    const top = spec("max_speed", "Maximum speed", "km/h", claim("180 km/h", 180, quote));
    expect(ask("wrong_attribute", `The Bober ${quote}.`, system("Bober", [top]))).toBeUndefined();
    for (const q of [
      "has a maximum range of 900 km at 180 km/h",
      "до 900 км при швидкості 180 км/год",
    ]) {
      const own = spec("max_speed", "Maximum speed", "km/h", claim("180 km/h", 180, q));
      expect(ask("wrong_attribute", `Bober ${q}.`, system("Bober", [own]))).toBeUndefined();
    }
  });

  it("does not ask a weight as the payload where a warhead is told of", () => {
    const heavy = (q: string) =>
      ask(
        "wrong_attribute",
        `${q}.`,
        system("Bober", [spec("weight_launch", "Launch weight", "kg", claim("50 kg", 50, q))]),
      );
    expect(heavy("The Bober has a mass of 50 kg")?.attribute).toBe("Payload capacity");
    expect(heavy("The Bober warhead has a mass of 50 kg")).toBeUndefined();
  });

  it("knows the words of a weight in Russian and Ukrainian, whole words only", () => {
    const quote = "несёт камеру 90 кг";
    const own = system("Бобер", [
      spec("payload", "Payload capacity", "kg", claim("90 кг", 90, quote)),
    ]);
    expect(ask("wrong_attribute", `Бобер ${quote}, готов весной.`, own)?.attribute).toBe(
      "Launch weight",
    );
    for (const word of ["вес известен", "его масса известна", "вага відома"])
      expect(ask("wrong_attribute", `Бобер ${quote}, ${word}.`, own)).toBeUndefined();
  });

  it("does not ask a sensor's range as its detection range", () => {
    const text = "The Bober has a range of 800 km.";
    expect(
      ask("wrong_attribute", text, ranged("a range of 800 km", { scope: "counter_uas" })),
    ).toBeUndefined();
    const sonar = "The Bober has a range of 800 km. It is an acoustic buoy.";
    expect(ask("wrong_attribute", sonar, ranged("a range of 800 km"))).toBeUndefined();
  });

  it("never asks a boat's length as a wingspan", () => {
    const text = "The Bober is 5 metres long.";
    const length = [spec("length", "Length", "m", claim("5 m", 5, "The Bober is 5 metres long"))];
    expect(ask("wrong_attribute", text, system("Bober", length))?.attribute).toBe("Wingspan");
    expect(
      ask("wrong_attribute", text, system("Bober", length, { domain: "Sea" })),
    ).toBeUndefined();
  });
});

describe("a claim asked about another system the post names", () => {
  const quote = "The Arrow 2 has a range of 150 km";
  const own = (over = {}) =>
    system("Arrow 2", [spec("range", "Range", "km", claim("150 km", 150, quote))], over);

  it("prefers a numbered sibling, and gives it the figure of the other", () => {
    const text = `${quote}. The Arrow 3 is newer. A report from the coast says nothing of either. The Harpy was seen there as well.`;
    const q = ask("named_system", text, own(), [system("Harpy"), system("Arrow 3")]);
    expect(q).toMatchObject({ system: { name: "Arrow 3" }, attribute: "Range", value: "150 km" });
  });

  it("leaves out systems told of together: one may be a part of the other", () => {
    const together = `${quote}. It is fired by the Harpy.`;
    expect(ask("named_system", together, own(), [system("Harpy")])).toBeUndefined();
    const apart = `${quote}. It was shown in May. The Harpy was shown in June.`;
    expect(ask("named_system", apart, own(), [system("Harpy")])?.system.name).toBe("Harpy");
  });

  it("leaves out an entry that may be the same system, or its umbrella", () => {
    const text = `${quote}. It was shown in May. The Harpy was shown in June.`;
    const harpy = (over: Partial<Drone>) => system("Harpy", [], over);
    expect(ask("named_system", text, own(), [harpy({ systemClass: "family" })])).toBeUndefined();
    expect(ask("named_system", text, own(), [harpy({ mergedInto: "x" })])).toBeUndefined();
    expect(ask("named_system", text, own({ aliases: ["Harpy"] }), [harpy({})])).toBeUndefined();
    const alias = `The Harpy, also known as the Arrow 2, is old. ${quote}.`;
    expect(ask("named_system", alias, own(), [harpy({})])).toBeUndefined();
  });

  it("leaves out a variant and its base, and a launcher whose letter its rocket shares", () => {
    const text = `${quote}. It was shown in May. The Harpy was shown in June.`;
    expect(
      ask("named_system", text, own({ variantOfId: "harpy" }), [system("Harpy")]),
    ).toBeUndefined();
    expect(
      ask("named_system", text, own(), [system("Harpy", [], { variantOfId: "arrow 2" })]),
    ).toBeUndefined();
    const rocket = "The M31 has a range of 80 km";
    const m31 = system("M31", [spec("range", "Range", "km", claim("80 km", 80, rocket))]);
    expect(
      ask("named_system", `${rocket}. The M142 fires it.`, m31, [system("M142")]),
    ).toBeUndefined();
  });

  it("leaves out a name inside another, unless something else tells the two apart", () => {
    const text = `${quote}. It was shown in May. The Arrow 2 Flamingo was shown in June.`;
    expect(ask("named_system", text, own(), [system("Arrow 2 Flamingo")])).toBeUndefined();
    // The same post, with a name that holds no part of the other: only the name rule differs.
    const apart = text.replace("Arrow 2 Flamingo", "Harpy Flamingo");
    expect(ask("named_system", apart, own(), [system("Harpy Flamingo")])).toBeDefined();
  });

  it("needs the quote to name its own system and not the other, and the figure once", () => {
    const other = [system("Arrow 3")];
    const make = (q: string) =>
      system("Arrow 2", [spec("range", "Range", "km", claim("150 km", 150, q))]);
    const text = `${quote}. The Arrow 3 is newer.`;
    expect(ask("named_system", text, make(quote), other)).toBeDefined();
    expect(ask("named_system", text, make("a range of 150 km"), other)).toBeUndefined();
    expect(ask("named_system", text, make(`${quote}. The Arrow 3`), other)).toBeUndefined();
    expect(ask("named_system", `${text} It is 150 km off.`, make(quote), other)).toBeUndefined();
  });

  it("reads two names written as one, in three languages, and in time on a hostile post", () => {
    for (const tie of ["(", ", also known as the ", " (a.k.a. ", ", відомий як ", " или "]) {
      const text = `The Arrow 3${tie}Arrow 2. ${quote}.`;
      expect(ask("named_system", text, own(), [system("Arrow 3")])).toBeUndefined();
    }
    const hostile = `${quote}. Arrow 3 ${"відом".repeat(4000)} ${"Arrow 2 відом Arrow 3 x ".repeat(400)}`;
    const started = performance.now();
    ask("named_system", hostile, own(), [system("Arrow 3")]);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("is not built on a post the reader would be shown only part of", () => {
    const text = `${quote}. The Arrow 3 is newer. ${"x ".repeat(16_000)}`;
    expect(ask("named_system", text, own(), [system("Arrow 3")])).toBeUndefined();
  });

  it("lets two variants of one base be told of together, as numbered siblings are", () => {
    const text = `${quote}. The Harpy is newer.`;
    expect(ask("named_system", text, own(), [system("Harpy")])).toBeUndefined();
    const pair = ask("named_system", text, own({ variantOfId: "base" }), [
      system("Harpy", [], { variantOfId: "base" }),
    ]);
    expect(pair?.system.name).toBe("Harpy");
  });

  it("does not take an ordinary word for a name, nor a figure filed under both", () => {
    const text = `${quote}. It was shown in May. It has more power than before.`;
    expect(ask("named_system", text, own(), [system("POWER")])).toBeUndefined();
    const both = `${quote}. It was shown in May. The Arrow 3 was shown in June.`;
    const same = system("Arrow 3", [spec("range", "Range", "km", claim("150 km", 150, "x"))]);
    expect(ask("named_system", both, own(), [same])).toBeUndefined();
  });

  it("leaves out a system when an entry that may be the same one holds the figure from this post", () => {
    const text = `${quote}. It was shown in May. The Harpy was shown in June.`;
    const kin = (over = {}) =>
      system("Harpy EG/Storm", [spec("range", "Range", "km", claim("150 km", 150, "x", over))]);
    const harpy = system("Harpy");
    expect(ask("named_system", text, own(), [harpy])).toBeDefined();
    expect(ask("named_system", text, own(), [harpy, kin()])).toBeUndefined();
    // From another post it says nothing about this one, and neither does an unrelated entry.
    expect(ask("named_system", text, own(), [harpy, kin({ sourceId: "p2" })])).toBeDefined();
    const stranger = system("Zond", [spec("range", "Range", "km", claim("150 km", 150, "x"))]);
    expect(ask("named_system", text, own(), [harpy, stranger])).toBeDefined();
  });
});

describe("a one-off event asked about as a specification", () => {
  const text = "The Bober has a wingspan of 5 metres.\nIt is built in Kyiv.";
  const winged = (over = {}) =>
    system(
      "Bober",
      [spec("wingspan", "Wingspan", "m", claim("5 m", 5, "The Bober has a wingspan of 5 metres"))],
      over,
    );

  it("adds one sentence after the quote's paragraph and asks its figure", () => {
    const q = ask("one_off", text, winged())!;
    expect(["Range", "Maximum altitude", "Maximum speed"]).toContain(q.attribute);
    expect(q.text).toContain(q.value);
    expect(q.text).toMatch(/metres\.\n\nOn one flight last week, a Bober [^\n]+\.\n\nIt is built/);
    // The rest of the post is as it was.
    expect(q.text.replace(/\n\nOn one flight[^\n]+\n/, "")).toBe(text);
  });

  it("never asks the claim's own measure, nor a figure the post already holds", () => {
    const quiet = "The Bober went 5 metres.";
    const every = [
      83, 117, 146, 212, 268, 334, 370, 640, 870, 1130, 1420, 1790, 74, 96, 128, 157, 183, 214,
    ];
    const c = (key: string, label: string) =>
      system("Bober", [spec(key, label, "m", claim("5 m", 5, "The Bober went 5 metres"))]);
    expect(ask("one_off", quiet, c("range", "Range"))?.family).not.toBe("range");
    for (let id = 0; id < 40; id++) {
      const own = system("Bober", [
        spec("range", "Range", "m", claim("5 m", 5, "The Bober went 5 metres", { id: `c${id}` })),
      ]);
      expect(ask("one_off", quiet, own)?.family).not.toBe("range");
    }
    expect(
      ask("one_off", `${quiet} ${every.join("; ")}`, c("wingspan", "Wingspan")),
    ).toBeUndefined();
  });

  it("says in every language and for every measure that it was one flight last week", () => {
    const once = {
      "The Bober has wings of 5 m": /On one flight last week, a Bober/,
      "Бобер має крила 5 м, її збирають": /Під час одного вильоту минулого тижня Бобер/,
      "Бобер имеет крылья 5 м, это мы": /В ходе одного вылета на прошлой неделе Бобер/,
    };
    for (const [post, said] of Object.entries(once)) {
      const measures = new Set<string>();
      for (let id = 0; id < 40; id++) {
        const c = claim("5 m", 5, post, { id: `c${id}` });
        const name = post.startsWith("The") ? "Bober" : "Бобер";
        const q = ask("one_off", post, system(name, [spec("wingspan", "Wingspan", "m", c)]))!;
        expect(q.text).toMatch(said);
        measures.add(q.attribute);
      }
      expect([...measures].sort()).toEqual(["Maximum altitude", "Maximum speed", "Range"]);
    }
  });

  it("asks only a measure the post is silent on, and nothing about a boat", () => {
    const full = `${text} It has a range, a speed and an altitude.`;
    expect(ask("one_off", full, winged())).toBeUndefined();
    expect(ask("one_off", text, winged({ domain: "Sea" }))).toBeUndefined();
  });
});

describe("which real-error controls a run asks", () => {
  const texts = new Map<string, string>();
  const drones = Array.from({ length: 12 }, (_, i) => {
    const quote = `The Bober has a range of ${800 + i} km`;
    texts.set(`p${i}`, `${quote}.`);
    const c = claim(`${800 + i} km`, 800 + i, quote, { id: `c${i}`, sourceId: `p${i}` });
    return system("Bober", [spec("range", "Range", "km", c)], { id: `d${i}` });
  });
  const candidates: ControlCandidate[] = controlCandidates(drones, new Set(), texts);
  const asked = (kinds: RealErrorKind[], claimIds: string[], post = (id: string) => `of-${id}`) =>
    kinds.flatMap((kind) =>
      claimIds.map((claimId) => ({ kind, claimId, sourceId: post(claimId) })),
    );
  const plan = (over = {}) =>
    planRealErrors({
      candidates,
      drones,
      texts,
      asked: [],
      usedPosts: new Set<string>(),
      turn: 1,
      limit: 4,
      ...over,
    });

  it("asks one per post, in step between the kinds, and never past the limit", () => {
    const picks = plan();
    expect(picks.map((p) => p.question.kind).sort()).toEqual([
      "one_off",
      "one_off",
      "wrong_attribute",
      "wrong_attribute",
    ]);
    expect(new Set(picks.map((p) => p.candidate.claim.sourceId)).size).toBe(4);
  });

  it("skips a post in use, a claim already asked as the kind, and a kind with enough answers", () => {
    const usedPosts = new Set([...texts.keys()].slice(0, 10));
    expect(
      plan({ usedPosts }).every((p) => ["p10", "p11"].includes(p.candidate.claim.sourceId)),
    ).toBe(true);
    const all = candidates.map((c) => c.claim.id!);
    expect(plan({ asked: asked(["one_off", "wrong_attribute"], all) })).toEqual([]);
    const enough = Array.from({ length: REAL_ERROR_ENOUGH.one_off }, (_, i) => `x${i}`);
    expect(plan({ asked: asked(["one_off", "wrong_attribute"], enough) })).toEqual([]);
  });

  it("never asks a post twice as the same kind, whichever of its claims was asked about", () => {
    const others = candidates.map((_, i) => `other-${i}`);
    const samePosts = (kinds: RealErrorKind[]) =>
      asked(kinds, others, (id) => id.replace("other-", "p"));
    expect(plan({ asked: samePosts(["one_off", "wrong_attribute"]) })).toEqual([]);
    expect(plan({ asked: samePosts(["one_off"]) }).map((p) => p.question.kind)).toEqual(
      Array(4).fill("wrong_attribute"),
    );
  });

  it("goes on about another system in the post past where the other kinds stop", () => {
    const post =
      "The Harpy has a range of 150 km. It was shown in May. The Bober was shown in June.";
    const c = claim("150 km", 150, "The Harpy has a range of 150 km", { id: "n1" });
    const pair = [system("Harpy", [spec("range", "Range", "km", c)]), system("Bober")];
    const named = (n: number) =>
      planRealErrors({
        candidates: controlCandidates(pair, new Set(), new Map([["p1", post]])),
        drones: pair,
        texts: new Map([["p1", post]]),
        asked: [
          ...asked(
            ["one_off", "wrong_attribute"],
            Array.from({ length: 100 }, (_, i) => `x${i}`),
          ),
          ...asked(
            ["named_system"],
            Array.from({ length: n }, (_, i) => `y${i}`),
          ),
        ],
        usedPosts: new Set(),
        turn: 1,
        limit: 4,
      }).map((p) => p.question.kind);
    expect(named(100)).toEqual(["named_system"]);
    expect(named(REAL_ERROR_ENOUGH.named_system)).toEqual([]);
  });

  it("starts elsewhere the next turn, so an unanswered control does not hold the rest up", () => {
    const first = (turn: number) => plan({ turn, limit: 1 })[0]!.candidate.claim.id;
    expect(new Set([1, 2, 3, 4, 5, 6].map(first)).size).toBeGreaterThan(1);
  });
});

describe("the record", () => {
  /** Makes answers, each about a post of its own unless one is named. */
  const answers = () => {
    let n = 0;
    return (
      kind: RealErrorKind,
      verdict: "supported" | "not_found" | "uncertain",
      model = "a",
      sourceId = `post-${++n}`,
    ) => ({ kind, verdict, model, sourceId, claimId: `claim-${++n}` });
  };

  it("lists every kind, counts by reader and leaves the undecided out of the bound", () => {
    const row = answers();
    const s = summarizeRealErrors([
      row("one_off", "supported"),
      row("one_off", "not_found", "b"),
      row("one_off", "uncertain", "b"),
    ]);
    expect(s.map((x) => x.kind)).toEqual([...REAL_ERROR_KINDS]);
    expect(s[0]).toMatchObject({ asked: 0, supported: 0, readers: [] });
    expect(s[2]).toMatchObject({ asked: 3, supported: 1, caught: 1, uncertain: 1 });
    expect(s[2]!.readers).toMatchObject([
      { model: "b", asked: 2, supported: 0, caught: 1 },
      { model: "a", asked: 1, supported: 1, caught: 0 },
    ]);
  });

  it("counts a post once, and as a mistake when any answer about it was one", () => {
    const row = answers();
    const [, named] = summarizeRealErrors([
      row("named_system", "not_found", "a", "broach"),
      row("named_system", "supported", "a", "broach"),
      row("named_system", "supported", "b", "broach"),
      row("named_system", "not_found", "a", "other"),
      row("named_system", "uncertain", "a", "other"),
      row("named_system", "uncertain", "a", "open"),
    ]);
    expect(named).toMatchObject({ asked: 6, supported: 1, caught: 1, uncertain: 1 });
    expect(named!.bound).toBeCloseTo(errorRateUpperBound(2, 1));
    expect(named!.readers).toMatchObject([
      { model: "a", asked: 5, supported: 1, caught: 1, uncertain: 1 },
      { model: "b", asked: 1, supported: 1, caught: 0, uncertain: 0 },
    ]);
  });

  it("is kept from the vote where it is read: the vote's query names its own kinds", () => {
    const read = (p: string) => readFileSync(resolve(__dirname, "../..", p), "utf8");
    const repo = read("src/shared/infra/postgres/verification-repo.server.ts");
    const votes = repo.slice(
      repo.indexOf("async controlVerdicts"),
      repo.indexOf("async realErrorVerdicts"),
    );
    expect(votes).toContain("kind in ('altered', 'true', 'wrong_system')");
    // Without the post every answer would count as one about the same post.
    const record = repo.slice(repo.indexOf("async realErrorVerdicts"));
    expect(record.slice(0, 400)).toContain('claim_id as "claimId", source_id as "sourceId"');
    const check = read("migrations/051_real_error_controls.sql");
    for (const kind of [...REAL_ERROR_KINDS, "altered", "true", "wrong_system", "challenger_true"])
      expect(check).toContain(`'${kind}'`);
  });
});
