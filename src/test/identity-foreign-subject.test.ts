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
function identity(text: string, semantic?: string, systems: readonly Drone[] = catalog) {
  const quote = text.split(/(?<=\.)\s+(?=\p{Lu})|\n/u).at(-1)!;
  const claim: SpecClaim = {
    id: "c",
    value: 56,
    source: "a",
    date: "2026-12-01T00:00:00.000Z",
    evidence: quote,
    sourceId: "p",
  };
  return identityCheck(shahed, claim, text, systems, AT, semantic);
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
    `${EN} The army received the Zarnitsa. It has a range of 56 km.`,
    `${UK} Військові отримали Зарницю. Її дальність — 56 км.`,
    `${RU} Военные получили Зарницу. Её дальность — 56 км.`,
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

  // Still passes. A verb that brings a thing in ("received", "ordered") is read; other sentences that
  // move the text on without naming a system are not, and "for the X" is as often a buyer.
  it.fails.each([
    `${EN} The range is 56 km for the Zarnitsa.`,
    `${EN} The Zarnitsa entered service in May. The drone has a range of 56 km.`,
    `${UK} Туди перекинули ППО. Система має дальність 56 км.`,
    `${RU} Туда перебросили ПВО. Система имеет дальность 56 км.`,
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
    // The nearest system named is this one, and the text has still moved on.
    "Shahed-136 hit Odesa. The Lancet-3 flew too. Two Shahed-136 fell. Air defence was moved in. The system has a range of 56 km.",
    "The Lancet-3 was shown first. The Shahed-136 followed. Iran says the range is 56 km.",
    "Шахед-136 атакував Одесу. Ланцет-3 теж літав. Шахед-136 влучив у склад. Туди перекинули ППО. Система має дальність 56 км.",
    "Шахед-136 атаковал Одессу. Ланцет-3 тоже летал. Шахед-136 попал в склад. Туда перебросили ПВО. Система имеет дальность 56 км.",
  ])("does not vouch for a figure, whichever was named last: %s", (text) => {
    expect(identity(text)).toMatchObject({
      verdict: "uncertain",
      rule: "identity.post_names_other",
    });
  });
});

describe("a sentence that names this system only as a target or a measure", () => {
  const sting = [shahed, drone("sting", "Sting")];
  const read = (text: string) => identity(text, undefined, sting);
  it.each([
    "The crew has downed 300 Shahed-136 drones. It has a range of 56 km.",
    "The new drone is smaller than the Shahed-136. It has a range of 56 km.",
    "Екіпаж збив 300 Шахед-136. Він має дальність 56 км.",
    "Новий дрон менший за Шахед-136. Він має дальність 56 км.",
    "Экипаж сбил 300 Шахед-136. Он имеет дальность 56 км.",
    "Новый дрон меньше, чем Шахед-136. Он имеет дальность 56 км.",
  ])("does not lead a later figure to it: %s", (text) => {
    expect(read(text).verdict).toBe("uncertain");
  });

  it.each([
    "The Shahed-136 is larger than the old loader. It has a range of 56 km.",
    "Шахед-136 більший за попередні. Він має дальність 56 км.",
    "Шахед-136 больше прежних. Он имеет дальность 56 км.",
  ])("is not found where this system is the subject: %s", (text) => {
    expect(read(text).verdict).toBe("pass");
  });
});
