import { describe, expect, it } from "vitest";
import type { Drone, SpecClaim } from "@/entities/drone/types";
import { identityCheck } from "@/entities/drone/verification-identity";

const AT = "2026-12-22T00:00:00.000Z";

const drone = (id: string, name: string, cyrillic?: string): Drone => ({
  id,
  name,
  ...(cyrillic ? { cyrillic } : {}),
  aliases: [],
  domain: "Air",
  origin: "IR",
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
});

const shahed = drone("shahed", "Shahed-136", "Шахед-136");
const catalog = [shahed, drone("lancet", "Lancet-3", "Ланцет-3")];

/** The verdict on a figure quoted from the last sentence or line of the text. */
function identity(text: string, semantic?: string) {
  const quote = text.split(/(?<=\.)\s+(?=\p{Lu})|\n/u).at(-1)!;
  const claim: SpecClaim = {
    id: "c",
    value: 56,
    source: "a",
    date: "2026-12-01T00:00:00.000Z",
    evidence: quote,
    sourceId: "p",
  };
  return identityCheck(shahed, claim, text, catalog, AT, semantic);
}

const EN = "Shahed-136 launches rose again.";
const UK = "Шахед-136 знову атакував Одесу.";
const RU = "Шахед-136 снова атаковал Одессу.";

// None of these is a sentence MUTATIONS builds: what is tested is the reading, not its wording.
describe("a figure of something the catalogue does not hold", () => {
  it.each([
    `${EN} The range of the Zarnitsa is 56 km.`,
    `${EN} Zarnitsa's range reaches 56 km.`,
    `${EN} The older Zarnitsa can fly 56 km.`,
    `${EN} With a range of 56 km, the Zarnitsa can reach the port.`,
    `${EN} The company said the drone is slower, while the Zarnitsa reaches 56 km.`,
    `${EN} Its predecessor could fly only 56 km.`,
    `${EN}\nZarnitsa\n• Range: 56 km`,
    `${UK} Дальність Зарниці становить 56 км.`,
    `${UK} Ракета «Зарниця» має дальність 56 км.`,
    `${UK} Його попередник долав лише 56 км.`,
    `${RU} Дальность Зарницы составляет 56 км.`,
    `${RU} Комплекс «Зарница» способен поражать цели на 56 км.`,
    `${RU} Предшественник пролетал лишь 56 км.`,
    // This system is named, beside the subject.
    "The Zarnitsa, unlike the Shahed-136, flies 56 km.",
    "The Zarnitsa flies 56 km further than the Shahed-136.",
    "Compared with the Shahed-136, the Zarnitsa has a range of 56 km.",
    "The Shahed-136's rival has a range of 56 km.",
    "Зарниця, на відміну від Шахед-136, має дальність 56 км.",
    "Зарница, в отличие от Шахед-136, летит на 56 км.",
  ])("is held: %s", (text) => {
    expect(identity(text).verdict).toBe("uncertain");
  });

  // Still passes: the other subject is brought in as an object, not a subject, and a name there
  // cannot be told from a place, a person or a maker ("The army left Kyiv. It has ...").
  it.fails.each([
    `${EN} The army received the Zarnitsa. It has a range of 56 km.`,
    `${EN} The range is 56 km for the Zarnitsa.`,
    `${UK} Військові отримали Зарницю. Її дальність — 56 км.`,
    `${RU} Военные получили Зарницу. Её дальность — 56 км.`,
  ])("known gap: %s", (text) => {
    expect(identity(text).verdict).toBe("uncertain");
  });

  it.each([
    "The Shahed-136, which Iran builds, has a range of 56 km.",
    "Lockheed Martin's Shahed-136 has a range of 56 km.",
    "The Army, which bought the Shahed-136 last year, says it flies 56 km.",
    "The Lancet is lighter than the Shahed-136, which flies 56 km.",
    "Система Шахед-136, яку будує Іран, має дальність 56 км.",
    "Шахед-136, который строит Иран, имеет дальность 56 км.",
    `${EN} The range is 56 km.`,
    `${EN} Iran says it can fly 56 km.`,
    `${UK} Морський апарат має дальність 56 км.`,
    `${UK} Заявлена дальність становить 56 км.`,
    `${RU} Заявленная дальность составляет 56 км.`,
    `${EN}\nSpecifications\n• Range: 56 km`,
    `${UK}\nХарактеристики\n• Дальність: 56 км`,
  ])("is not found where the subject is this system: %s", (text) => {
    expect(identity(text).verdict).toBe("pass");
  });
});

describe("a post that names several systems", () => {
  it.each([
    // The nearest system named before the figure is this one.
    `The Lancet-3 was shown first. The Shahed-136 followed. Iran says the range is 56 km.`,
    `Ланцет-3 показали першим. Шахед-136 показали потім. За даними виробника, дальність 56 км.`,
    `Ланцет-3 показали первым. Шахед-136 показали потом. По данным компании, дальность 56 км.`,
  ])("vouches for a figure after a sentence that names this one alone: %s", (text) => {
    expect(identity(text)).toMatchObject({ verdict: "pass", rule: "identity.post" });
  });

  it.each([
    `The Shahed-136 was shown first. The Lancet-3 followed. Iran says the range is 56 km.`,
    `Шахед-136 показали першим. Ланцет-3 показали потім. За даними виробника, дальність 56 км.`,
    `Шахед-136 показали первым. Ланцет-3 показали потом. По данным компании, дальность 56 км.`,
    // Both in the nearest sentence that names any.
    `The Lancet-3 and the Shahed-136 were shown. Iran says the range is 56 km.`,
    `Показали Ланцет-3 і Шахед-136. За даними виробника, дальність 56 км.`,
    `Показали Ланцет-3 и Шахед-136. По данным компании, дальность 56 км.`,
    // Another subject between.
    `The Lancet-3 was shown. The Shahed-136 followed. A new missile was shown. Tests gave a range of 56 km.`,
  ])("does not when the nearest names another, or something comes between: %s", (text) => {
    expect(identity(text).verdict).toBe("uncertain");
  });

  it("never vouches for a price", () => {
    const text = "The Lancet-3 was shown. The Shahed-136 followed. The company asks $56 for one.";
    expect(identity(text, "cost.unit").verdict).toBe("uncertain");
  });
});
