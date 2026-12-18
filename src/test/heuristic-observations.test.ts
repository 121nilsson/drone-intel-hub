import { describe, expect, it } from "vitest";
import { extractFacts } from "@/shared/infra/heuristics";

const spec = (text: string, key: string) => extractFacts(text).specs.find((s) => s.key === key);

describe("guidance", () => {
  it("judges each GPS mention on its own: jamming in another sentence does not cancel it", () => {
    const f = extractFacts("The drone uses GPS guidance. Separately, GPS jamming was reported.");
    expect(f.guidance).toEqual(["GPS"]);
  });

  it("does not read the 'no' inside a word as an absence of GPS", () => {
    expect(extractFacts("A well-known GPS receiver guides it.").guidance).toEqual(["GPS"]);
  });

  it("drops a mention that names an absence or a threat", () => {
    expect(
      extractFacts("It flies without stable GPS and is immune to GPS jamming.").guidance,
    ).toEqual([]);
  });

  it("quotes the sentence that names the modes, so the evidence is in the post", () => {
    const text = "Specs follow. Shahed-136 uses GPS/INS with a wingspan of 2.5 m. Nothing else.";
    const g = spec(text, "guidance");
    expect(g?.value).toBe("GPS, INS");
    expect(g?.evidence).toBe("Shahed-136 uses GPS/INS with a wingspan of 2.5 m.");
    expect(text).toContain(g!.evidence!);
  });

  it("reads a mode in another registered language", () => {
    expect(extractFacts("Дрон має інерціальну навігацію.").guidance).toEqual(["inertial"]);
  });

  it("drops a GPS mention followed by a threat word in another language", () => {
    expect(extractFacts("Дрон устойчив к GPS-подавлению.").guidance).toEqual([]);
  });

  it("stays linear on a post of many short GPS sentences (third-party text)", () => {
    const started = performance.now();
    extractFacts("GPS. ".repeat(20000));
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe("sensors", () => {
  it("does not store a common word as a camera model", () => {
    const sensors = extractFacts("It carries a thermal camera and the EO camera.").sensors;
    expect(sensors.map((s) => [s.category, s.model])).toEqual([
      ["thermal", undefined],
      ["eo", undefined],
    ]);
  });

  it("does not start a camera kind inside a word", () => {
    expect(extractFacts("Operators mounted their camera. A video camera records.").sensors).toEqual(
      [],
    );
  });

  it("reads a model named before or after the camera", () => {
    expect(extractFacts("Fitted with a Wiris 640 thermal camera.").sensors[0]?.model).toBe(
      "Wiris 640",
    );
    const uk = extractFacts("Встановлено тепловізійну камеру Boson 640.").sensors[0];
    expect(uk).toMatchObject({ category: "thermal", model: "Boson 640" });
  });
});

describe("propulsion", () => {
  it("reads the engine after 'powered by a'", () => {
    const c = extractFacts("The drone is powered by a Mado MD-550 engine.").components;
    expect(c.map((x) => x.model)).toEqual(["Mado MD-550"]);
  });
});

describe("counted equipment in another language", () => {
  it("files a Ukrainian count under the same key as an English one", () => {
    expect(spec("Дрон оснащений 2 камерами.", "cameras")?.value).toBe(2);
  });

  it("does not read another language's word that is also English as that language's noun", () => {
    expect(spec("The unit fielded 3 robot dogs.", "missiles")).toBeUndefined();
  });

  it("does not count combustion chambers as cameras", () => {
    expect(spec("Двигатель имеет 2 камеры сгорания.", "cameras")).toBeUndefined();
  });

  it("skips an attack tally", () => {
    expect(spec("Ворог запустив 30 ракет по місту.", "missiles")).toBeUndefined();
  });
});

describe("fiber spool", () => {
  it("reads a spool length in another registered language", () => {
    expect(spec("Котушка містить 10 км оптоволокна.", "fiber_spool")?.value).toBe(10);
  });

  it("does not read a range followed by a fiber-optic clause as a spool", () => {
    expect(spec("A range of 20 km, fiber optic control.", "fiber_spool")).toBeUndefined();
  });
});
