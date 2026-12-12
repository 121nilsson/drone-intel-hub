import { describe, expect, it } from "vitest";
import { repairDrone } from "@/entities/drone/repair";
import { groupPayloads, isWeaponCount, payloadKind } from "@/entities/drone/payload-kind";
import { groupSensors, sensorCategoryFor, sensorKind } from "@/entities/drone/sensor-kind";
import type { Drone, PayloadObservation, SensorObservation } from "@/entities/drone/types";
import { propulsionIdFor } from "@/entities/normalization/taxonomy";

/**
 * Categorical values the reports wrote many ways: propulsion strings, sensor names and payload
 * names, in English, Ukrainian and Russian. Each case is a string found in the live catalogue.
 */

const drone = (over: Partial<Drone> = {}): Drone => ({
  id: "d",
  name: "d",
  aliases: [],
  domain: "Air",
  origin: "RU",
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
  ...over,
});

const sensor = (name: string, category: SensorObservation["category"] = "other") => ({
  name,
  category,
});

describe("propulsion lexicon", () => {
  it("maps spelling variants to one entry, whatever the case and punctuation", () => {
    for (const s of [
      "Electric",
      "electric",
      "ELECTRIC",
      "Electric (laser-based)",
      "fully electric",
    ])
      expect(propulsionIdFor(s)).toBe("electric");
    for (const s of ["jet", "Jet", "jet-powered", "jet‑powered", "turbojet", "Turbojet engine"])
      expect(propulsionIdFor(s)).toBe("turbojet");
    for (const s of ["solid rocket motor", "Solid rocket", "solid-fuel", "rocket"])
      expect(propulsionIdFor(s)).toBe("rocket");
  });

  it("reads Ukrainian and Russian, inflected forms included", () => {
    expect(propulsionIdFor("твердопаливний двигун")).toBe("rocket");
    expect(propulsionIdFor("одноступеневого твердопаливного прискорювача")).toBe("rocket");
    expect(propulsionIdFor("поршневий двигун")).toBe("piston");
    expect(propulsionIdFor("двотактный бензиновый двигатель DLE60")).toBe("piston");
    expect(propulsionIdFor("ДВС")).toBe("piston");
    expect(propulsionIdFor("реактивный двигатель")).toBe("turbojet");
    expect(propulsionIdFor("малогабаритные турбореактивные двигатели")).toBe("turbojet");
    expect(propulsionIdFor("Електрична: чотири електродвигуни по 1,5 кВт")).toBe("electric");
    expect(propulsionIdFor("акумуляторна батарея")).toBe("electric");
    expect(propulsionIdFor("водометний рушій")).toBe("waterjet");
  });

  it("lets a system outrank the parts it names, and leaves two unranked plants ambiguous", () => {
    expect(propulsionIdFor("hybrid-electric")).toBe("hybrid");
    expect(propulsionIdFor("hybrid (internal combustion engine + battery)")).toBe("hybrid");
    expect(propulsionIdFor("scramjet (with rocket booster)")).toBe("ramjet");
    expect(propulsionIdFor("jet and rocket")).toBeUndefined();
    expect(propulsionIdFor("Diesel-electric")).toBeUndefined();
  });

  it("maps nothing for a string that names no propulsion", () => {
    for (const s of [
      "Unknown",
      "",
      "none",
      "not mentioned",
      "Saab 340-based",
      "Pratt & Whitney PW300-series engine",
      "tracked",
      "6×6 truck (FAP 2026)",
      "Hybrid structure (metal frames with composite skins)",
      "Thermal battery (single-use, instead of lithium-ion batteries)",
      "business jet-based",
    ])
      expect(propulsionIdFor(s)).toBeUndefined();
  });
});

describe("propulsion repair", () => {
  it("fills a missing id and keeps the string the report wrote", () => {
    const r = repairDrone(drone({ propulsion: "Turbojet engine" }));
    expect(r.drone.propulsionId).toBe("turbojet");
    expect(r.drone.propulsion).toBe("Turbojet engine");
    expect(r.changes.map((c) => c.kind)).toEqual(["propulsion"]);
  });

  it("never changes an id that is set, and fills nothing for Unknown", () => {
    const set = drone({ propulsion: "electric", propulsionId: "hybrid" });
    expect(repairDrone(set).drone.propulsionId).toBe("hybrid");
    expect(repairDrone(drone()).drone.propulsionId).toBeUndefined();
  });
});

describe("sensor kinds", () => {
  it("groups the Geran list by kind across languages", () => {
    const names = [
      "magnetometer",
      "магнітометри",
      "магнітометр (magnetometer)",
      "датчики",
      "Inertial sensors",
      "camera",
      "camera",
      "camera",
      "cameras",
      "thermal imaging sensor",
      "altimeter",
      "internal altitude sensor",
      "Compass",
    ];
    const groups = groupSensors(names.map((name) => sensor(name)));
    const by = Object.fromEntries(groups.map((g) => [g.kind, g.observations.length]));
    expect(by).toEqual({
      camera: 4,
      magnetometer: 3,
      inertial: 1,
      thermal: 1,
      altimeter: 2,
      compass: 1,
      unstated: 1,
    });
    // Nothing is merged: every observation is still there under its own name.
    expect(groups.flatMap((g) => g.observations)).toHaveLength(names.length);
  });

  it("counts a report once however many times it names a kind", () => {
    const g = groupSensors([
      { ...sensor("camera"), sourceId: "p1" },
      { ...sensor("cameras"), sourceId: "p1" },
      { ...sensor("камера"), sourceId: "p2" },
    ]);
    expect(g[0]).toMatchObject({ kind: "camera", reports: 2 });
  });

  it("reads a bare 'sensors' as the unstated kind and a product name by its category", () => {
    for (const n of ["sensors", "датчики", "бортові датчики", "Sensors"])
      expect(sensorKind(sensor(n))).toBe("unstated");
    expect(sensorKind(sensor("Giraffe 1X", "radar"))).toBe("radar");
    expect(sensorKind(sensor("Giraffe 1X"))).toBe("other");
  });

  it("reads thermal and infrared in three languages, ahead of the camera they sit in", () => {
    for (const n of ["thermal camera", "тепловізійна камера", "тепловизор", "інфрачервона камера"])
      expect(sensorKind(sensor(n))).toBe("thermal");
    expect(sensorKind(sensor("радиолокационная станция"))).toBe("radar");
  });
});

describe("sensor repair", () => {
  it("sets a category only to a value in the stored union", () => {
    const r = repairDrone(
      drone({
        sensors: [
          sensor("thermal camera"),
          sensor("інфрачервона камера"),
          sensor("3D radar"),
          sensor("magnetometer"),
          sensor("sensors"),
          sensor("EO camera", "radar"),
        ],
      }),
    );
    const cats = (r.drone.sensors ?? []).map((s) => s.category);
    expect(cats).toEqual(["thermal", "ir", "radar", "other", "other", "radar"]);
    const union = ["camera", "eo", "ir", "thermal", "radar", "lidar", "other"];
    for (const s of ["thermal camera", "magnetometer", "Compass", "камера", "electro-optical"])
      expect(union).toContain(sensorCategoryFor({ name: s }) ?? "other");
  });
});

describe("payload kinds", () => {
  it("groups across languages", () => {
    const payload = (name: string, category?: string): PayloadObservation => ({
      name,
      ...(category ? { category } : {}),
    });
    expect(payloadKind(payload("warhead"))).toBe("warhead");
    expect(payloadKind(payload("бойова частина"))).toBe("warhead");
    expect(payloadKind(payload("осколково-фугасна бойова частина"))).toBe("warhead");
    expect(payloadKind(payload("боєприпаси"))).toBe("ammunition");
    expect(payloadKind(payload("leaflets"))).toBe("leaflets");
    expect(payloadKind(payload("Propaganda leaflets with QR codes"))).toBe("leaflets");
    expect(payloadKind(payload("propaganda leaflets with phishing QR code"))).toBe("leaflets");
    expect(payloadKind(payload("AIM-120 AMRAAM", "air-to-air missile"))).toBe("missile");
    expect(payloadKind(payload("зенітна керована ракета"))).toBe("missile");
    expect(payloadKind(payload("Cicada interceptor", "interceptor drone"))).toBe("drones");
    expect(payloadKind(payload("THAAD interceptor", "interceptor"))).toBe("missile");
    expect(payloadKind(payload("undersea mines", "mines"))).toBe("mine");
    expect(payloadKind(payload("mission payload"))).toBe("unstated");
    const g = groupPayloads([payload("leaflets"), payload("листівки"), payload("warhead")]);
    expect(g.map((x) => [x.kind, x.observations.length])).toEqual([
      ["leaflets", 2],
      ["warhead", 1],
    ]);
  });
});

describe("payload repair", () => {
  const payload = (name: string, quantity: number, evidence: string): PayloadObservation => ({
    name,
    quantity,
    evidence,
  });

  it("drops a headline count of weapons and a count of weapons fired", () => {
    expect(isWeaponCount(payload("missile", 600, "600 Missiles"))).toBe(true);
    expect(isWeaponCount(payload("bomb", 250, "250 bombs"))).toBe(true);
    expect(
      isWeaponCount(payload("RM-48U", 12, "Russia reportedly fired 12 RM-48U missiles from S-400")),
    ).toBe(true);
  });

  it("keeps a real payload with a quantity, large or small", () => {
    expect(isWeaponCount(payload("bombs", 4, "4 bombs"))).toBe(false);
    expect(isWeaponCount(payload("missiles", 2, "2 missiles"))).toBe(false);
    expect(
      isWeaponCount(payload("Stinger missiles", 12, "carried alongside up to 12 Stinger missiles")),
    ).toBe(false);
    expect(isWeaponCount(payload("rockets", 42, "a single F-16 can carry 42 of the rockets"))).toBe(
      false,
    );
    expect(
      isWeaponCount(payload("Cicada interceptor", 36, "Packed With 36 Cicada Interceptors")),
    ).toBe(false);
    expect(isWeaponCount(payload("missile", 600, ""))).toBe(false);
  });

  it("removes the count from the entry and reports it", () => {
    const geran = drone({
      payloads: [payload("missile", 600, "600 Missiles"), payload("warhead", 1, "50 kg warhead")],
    });
    const r = repairDrone(geran);
    expect(r.drone.payloads?.map((p) => p.name)).toEqual(["warhead"]);
    expect(r.changes).toEqual([
      expect.objectContaining({
        kind: "payloads",
        detail: expect.stringContaining("missile × 600"),
      }),
    ]);
  });
});

describe("repair is idempotent", () => {
  it("changes nothing the second time", () => {
    const first = repairDrone(
      drone({
        propulsion: "Solid rocket motor",
        sensors: [sensor("thermal camera"), sensor("3D radar")],
        payloads: [
          { name: "missile", quantity: 600, evidence: "600 Missiles" },
          { name: "warhead", evidence: "a warhead" },
        ],
      }),
    );
    expect(first.changes.length).toBeGreaterThan(0);
    const second = repairDrone(first.drone);
    expect(second.changes).toEqual([]);
    expect(second.drone).toEqual(first.drone);
  });
});
