import { describe, expect, it } from "vitest";
import { bestCounterpart } from "@/entities/drone/best-counterpart";
import { capabilities } from "@/entities/drone/capabilities";
import type { Drone, SpecAttribute, SpecClaim } from "@/entities/drone/types";

type State = "verified" | "uncertain" | "rejected";
const spec = (label: string, semantic: string, unit: string, value: number, state?: State) =>
  ({
    key: label.toLowerCase().replace(/ /g, "_"),
    label,
    semantic,
    unit,
    discoveredBy: "ai",
    claims: [
      {
        value,
        raw: `${value} ${unit}`,
        sourceUnit: unit,
        sourceUnitBasis: "value_text",
        source: "A · https://a.example",
        sourceId: "a|1",
        date: "2026-12-01T00:00:00.000Z",
        ...(state ? { verification: { state, checks: [] } } : {}),
      } as unknown as SpecClaim,
    ],
  }) as SpecAttribute;
const system = (specs: SpecAttribute[], over: Partial<Drone> = {}) =>
  ({ id: "x", name: "X", domain: "Air", scope: "unmanned", specs, ...over }) as Drone;
const labels = (d: Drone) => capabilities(d).map((c) => c.spec.label);

describe("what a system can do", () => {
  it("shows one figure per measure, the confirmed one before a better-ranked unconfirmed one", () => {
    const d = system([
      spec("Wingspan", "dimension.wingspan", "m", 3),
      spec("Endurance", "endurance.flight", "h", 5, "verified"),
      spec("Maximum speed", "speed.max", "km/h", 205, "uncertain"),
      spec("Cruise speed", "speed.cruise", "km/h", 180, "verified"),
      spec("Range", "range.max", "km", 900, "uncertain"),
      spec("Payload", "payload.capacity", "kg", 60, "verified"),
    ]);
    expect(labels(d)).toEqual(["Range", "Cruise speed", "Endurance", "Payload"]);
    expect(capabilities(d).map((c) => c.standing)).toEqual([
      "unconfirmed",
      "confirmed",
      "confirmed",
      "confirmed",
    ]);
  });

  it("fills a short list with size and weight, and never shows more than six", () => {
    const few = system([
      spec("Wingspan", "dimension.wingspan", "m", 3),
      spec("Range", "range.max", "km", 900),
    ]);
    expect(labels(few)).toEqual(["Range", "Wingspan"]);
    const many = system([
      spec("Range", "range.max", "km", 900),
      spec("Detection range", "range.detection", "km", 40),
      spec("Speed", "speed.max", "km/h", 200),
      spec("Endurance", "endurance.flight", "h", 5),
      spec("Payload", "payload.capacity", "kg", 60),
      spec("Warhead", "payload.warhead", "kg", 50),
      spec("Ceiling", "altitude.max", "km", 5),
    ]);
    expect(labels(many)).toHaveLength(6);
  });

  it("never shows a figure whose only claim was rejected", () => {
    expect(labels(system([spec("Range", "range.max", "km", 9000, "rejected")]))).toEqual([]);
  });

  it("does not call a figure nothing has checked confirmed", () => {
    expect(capabilities(system([spec("Range", "range.max", "km", 900)]))[0]!.standing).toBe(
      "unchecked",
    );
  });

  it("knows a naval or ground system by its reach too", () => {
    const gun = system([spec("Engagement range", "range.engagement", "km", 1, "verified")], {
      domain: "Sea",
    });
    expect(labels(gun)).toEqual(["Engagement range"]);
  });
});

describe("the counterpart to compare with", () => {
  const range = spec("Range", "range.max", "km", 900);
  const speed = spec("Speed", "speed.max", "km/h", 200);
  it("is the linked one with figures for most of the same measures", () => {
    const one = system([range], { id: "one" });
    const two = system([range, speed], { id: "two" });
    expect(bestCounterpart(system([range, speed]), [one, two])?.id).toBe("two");
    expect(bestCounterpart(system([]), [one, two])?.id).toBe("one");
    expect(bestCounterpart(system([range]), [])).toBeUndefined();
  });
});
