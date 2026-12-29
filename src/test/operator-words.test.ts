import { describe, expect, it } from "vitest";
import { saysSideHas } from "@/entities/drone/operator-words";

/** Quotes from the posts behind operators in the live catalogue on 2026-12-28, unless constructed. */
describe("a post that says one side has a system", () => {
  it.each([
    [
      "одним из пораженных радаров стал используемая украинской армией РЛС П-18 «Терек».",
      "P-18",
      "UA",
    ],
    ["Ukrainian MiG-29 pilots shot down nine Geran-4 drones in 48 hours.", "MiG-29", "UA"],
    ["Движущийся РСЗО «Град» ВСУ поражен расчетом РУК «Ланцет»", "Grad", "UA"],
    ["The 3rd Assault Brigade just took down a Russian Mi-8 helicopter", "Mi-8", "RU"],
    ["Х-59 используют Россия, Индия. Для ВСУ С-300 — одна из основ наземной ПВО", "С-300", "UA"],
    [
      "винищувачі МиГ-29 Повітряних Сил України для знищення російських дронів активно застосовують застарілі ракети Р-60.",
      "Р-60",
      "UA",
    ],
    // Constructed: the archive has no post on a captured one in use.
    ["ВСУ применяют трофейные «Молнии»", "Molniya", "UA"],
    ["Украинские военные используют захваченные «Герани-5»", "Geran-5", "UA"],
    ["Росіяни використовують трофейні «Вампіри»", "Vampire", "RU"],
    ["Український протиповітряний комплекс «Бук»", "Buk", "UA"],
    ["Ukrainian forces used a captured Geran-2 against a depot.", "Geran-2", "UA"],
    ["ЗСУ застосували трофейну «Герань-2».", "Geran-2", "UA"],
    ["Captured Vampire drones used by Russian forces near Kupiansk", "Vampire", "RU"],
  ])("%s", (text, name, side) => {
    expect(saysSideHas(text, [name], side)).toBe(true);
  });

  it.each([
    [
      "Ukraine’s robotic air defence turrets have intercepted Geran-4 and Geran-5 drones, according to the country’s Ministry of Defence",
      "Geran-5",
      "UA",
    ],
    [
      "Ukraine’s State Emergency Service also discovered an unexploded warhead from a Russian Geran-4 drone",
      "Geran-4",
      "UA",
    ],
    [
      "российские FPV-дроны поразили автоматическую пулемётную турель Sky Sentinel с 12,7-мм пулемётом Браунинга",
      "Sky Sentinel",
      "RU",
    ],
    [
      "A heavy Vampire hexacopter struck a russian ammunition cache near Dvorichanske in the Kharkiv region.",
      "Vampire",
      "RU",
    ],
    [
      "a Russian jet drone: how Zirka’s upgrade scored its kill. The interceptor’s vision software detects the target",
      "ZIRKA",
      "RU",
    ],
    ["Українські дрони FP-1 в Омській області уразили найбільший завод Росії.", "FP-1", "RU"],
    ["ЗСУ збили «Герань-2» над Одесою.", "Geran-2", "UA"],
    ["Ukraine says Russian Geran-5 drones flew over the city", "Geran-5", "UA"],
    ["Ukrainian Geran-4 decoys", "Geran-5", "UA"],
  ])("not in: %s", (text, name, side) => {
    expect(saysSideHas(text, [name], side)).toBe(false);
  });

  it("knows only the two sides, and no name shorter than three letters", () => {
    expect(saysSideHas("Iranian Shahed-136", ["Shahed-136"], "IR")).toBe(false);
    expect(saysSideHas("Ukrainian K2 drones", ["K2"], "UA")).toBe(false);
  });
});
