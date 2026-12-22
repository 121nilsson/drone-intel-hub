import { describe, expect, it } from "vitest";
import { extractFacts } from "@/shared/infra/heuristics/facts";

const speeds = (raw: string) =>
  extractFacts(raw)
    .specs.filter((s) => s.key.includes("speed"))
    .map((s) => `${s.key}=${s.value}${s.unit}`);

describe("a speed that is a limit or a link's is no system's", () => {
  it.each([
    "The network has an artificial speed limit of 161 km/h.",
    "A 161 km/h speed limit on satellite terminals took effect.",
    "Ukraine seeks a 450 kph network limit.",
    "Connectivity at speeds of at least 450 kph is needed.",
    "The link drops above 161 km/h.",
    "The connection is lost at different speeds, ranging from 72 to 161 km/h.",
    "The connection is lost when the drone flies faster than 161 km/h.",
    "Terminals stopped working at 130–161 km/h.",
    "Connections were stable again at speeds above 400 km/h.",
    "Зв'язок зникає після 161 км/год.",
    "Після перевищення швидкості 161 км/год зв'язок повністю зникає.",
    "Термінали втрачали зв'язок на швидкості до 70 км/год.",
    "Встановили ліміт швидкості близько 160 км/год.",
    "Связь пропадала на скорости свыше 160 км/ч.",
    "Перебои интернета при движении терминалов со скоростью свыше 160 км/ч.",
    "Ввели ограничение скорости 160 км/ч.",
  ])("does not read %j", (raw) => expect(speeds(raw)).toEqual([]));

  it.each([
    ["The drone has a speed limited to 160 km/h by its engine.", ["speed=160km/h"]],
    ["Its top speed is limited to 120 km/h.", ["max_speed=120km/h"]],
    ["The drone reaches 450 km/h.", ["speed=450km/h"]],
    ["The drone, flown over a satellite link, travels at 160 km/h.", ["speed=160km/h"]],
    ["Controlled over a satellite link at speeds of 160 km/h.", ["speed=160km/h"]],
    ["It carries a satellite terminal and has a speed of 160 km/h.", ["speed=160km/h"]],
    ["The drone reached 161 km/h before the connection dropped.", ["speed=161km/h"]],
    ["It has an altitude limit of 5 km and a speed of 90 km/h.", ["speed=90km/h"]],
    ["Його максимальна швидкість обмежена до 120 км/год.", ["max_speed=120km/h"]],
    ["Швидкість обмежена двигуном до 160 км/год.", ["speed=160km/h"]],
    ["Дрон розвиває 450 км/год і тримає зв'язок.", ["speed=450km/h"]],
    ["Его максимальная скорость ограничена 120 км/ч.", ["max_speed=120km/h"]],
    ["Скорость ограничена двигателем до 160 км/ч.", ["speed=160km/h"]],
    ["Дрон достигает 450 км/ч и держит связь.", ["speed=450km/h"]],
    // Something else is limited, and the drone moves.
    ["In restricted airspace the drone flies at up to 100 km/h.", ["max_speed=100km/h"]],
    ["В обмеженому просторі дрон розвиває швидкість до 100 км/год.", ["max_speed=100km/h"]],
    ["В ограниченном пространстве дрон развивает скорость до 100 км/ч.", ["max_speed=100km/h"]],
  ])("still reads %j", (raw, expected) => expect(speeds(raw)).toEqual(expected));

  it("knows the limit again where the post only repeats the figure", () => {
    const limit = "The network has a speed limit of 161 km/h.";
    expect(speeds(`Network capped at 161 km/h. ${limit}`)).toEqual([]);
    expect(speeds(`The Hornet flies at 90 km/h. ${limit}`)).toEqual(["speed=90km/h"]);
    // A stated top speed is the system's, whatever the limit is.
    expect(speeds(`${limit} The Hornet has a top speed of 161 km/h.`)).toEqual([
      "max_speed=161km/h",
    ]);
  });
});

describe("a top or cruise speed written after its figure", () => {
  it.each([
    ["the around 100 km/h optimal cruise speed", ["cruise_speed=100km/h"]],
    ["a 600 km/h top speed", ["max_speed=600km/h"]],
    ["досягає 100 км/год крейсерської швидкості", ["cruise_speed=100km/h"]],
    ["достигает 100 км/ч крейсерской скорости", ["cruise_speed=100km/h"]],
    // The words after belong to the next figure.
    ["speed 150 km/h, cruise speed 100 km/h", ["cruise_speed=100km/h", "speed=150km/h"]],
    ["speed 150 km/h cruise speed 100 km/h", ["cruise_speed=100km/h", "speed=150km/h"]],
  ])("%s", (raw, expected) => expect(speeds(raw).sort()).toEqual(expected));
});

describe("a range put at a figure", () => {
  const ranges = (raw: string) =>
    extractFacts(raw)
      .specs.filter((s) => s.key.includes("range"))
      .map((s) => `${s.key}=${s.value}${s.unit}`);
  it("is read, and a reach stated by a verb keeps its key", () => {
    expect(ranges("The maker puts the range of the current missile at 480 km.")).toEqual([
      "range=480km",
    ]);
    expect(ranges("It can detect drones at ranges exceeding 3 kilometers.")).toEqual([
      "detection_range=3km",
    ]);
  });
});
