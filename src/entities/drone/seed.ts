import { STARTING_SOURCE } from "./starting-data";
import type { Drone, SpecAttribute } from "./types";

/** The day the starting catalogue was written, the only date known for it. */
const WRITTEN = "2026-10-05T00:00:00.000Z";
/** Figures from before the catalogue read any report: no outlet and no date is known for them. */
const s = (
  key: string,
  label: string,
  unit: string | undefined,
  values: (number | string)[],
): SpecAttribute => ({
  key,
  label,
  ...(unit ? { unit } : {}),
  discoveredBy: "seed",
  claims: values.map((value, i) => ({
    // Deterministic identity: seed claims are recreated on every process start, and the same
    // seeded figure must keep the same review across those restarts. `i` keeps two identical
    // seed figures in one attribute distinct.
    id: `seed:${key}:${i}:${String(value)}`,
    value,
    source: STARTING_SOURCE,
    date: "",
  })),
});

export const SEED_DRONES: Drone[] = [
  {
    id: "geran-2",
    name: "Geran-2",
    cyrillic: "Герань-2",
    aliases: ["Shahed-136", "Shahed", "Moped"],
    domain: "Air",
    origin: "IR",
    operators: ["RU"],
    propulsion: "Piston (MD-550)",
    summary:
      "Long-range delta-wing loitering munition, now license-produced at Alabuga with Kometa-M anti-jam GNSS.",
    specs: [
      s("cruise_speed", "Cruise speed", "km/h", [185, 180, 190]),
      s("range", "Range", "km", [2000, 1800, 2500]),
      s("payload", "Warhead", "kg", [50, 90, 50]),
      s("cameras", "Onboard cameras", undefined, [1]),
    ],
    rf: [
      { role: "gnss", band: "L1/L2", freqMHz: [1227, 1602], notes: "GPS/GLONASS" },
      { role: "antijam", band: "CRPA", notes: "Kometa-M 8-element" },
      {
        role: "uplink",
        band: "LTE/3G",
        freqMHz: [800, 2600],
        notes: "Modem telemetry on newer lots",
      },
    ],
    components: [
      { part: "Engine MD-550 clone", manufacturer: "Mado / Limbach copy", origin: "IR" },
      { part: "Kometa-M CRPA", manufacturer: "VNIIR-Progress", origin: "RU" },
      { part: "MCU STM32", manufacturer: "STMicroelectronics", origin: "CH" },
    ],
    evolution: [
      {
        date: "",
        kind: "payload",
        description: "Thermobaric warhead variant observed",
        source: STARTING_SOURCE,
      },
      {
        date: "",
        kind: "payload",
        description: "Warhead claims upgraded 50 → 90 kg",
        source: STARTING_SOURCE,
      },
      {
        date: "",
        kind: "other",
        description: "Rear-facing camera + LTE modem for in-flight retasking",
        source: STARTING_SOURCE,
      },
    ],
    counterpartIds: ["lyutyi"],
    createdAt: WRITTEN,
    updatedAt: WRITTEN,
  },
  {
    id: "lyutyi",
    name: "FP-1 / Lyutyi",
    cyrillic: "Лютий",
    aliases: ["Liutyi", "AN-196"],
    domain: "Air",
    origin: "UA",
    operators: ["UA"],
    propulsion: "Piston",
    summary:
      "Ukrainian long-range strike UAV used against refineries and airbases deep inside Russia.",
    specs: [
      s("cruise_speed", "Cruise speed", "km/h", [200, 180]),
      s("range", "Range", "km", [1000, 1500]),
      s("payload", "Warhead", "kg", [75, 50]),
    ],
    rf: [
      { role: "gnss", band: "L1", freqMHz: [1575, 1576] },
      { role: "antijam", band: "CRPA", notes: "Domestic 4-element" },
      { role: "uplink", band: "Satcom", notes: "Unconfirmed" },
    ],
    components: [{ part: "Engine", manufacturer: "Unknown (Chinese ICE)", origin: "CN" }],
    evolution: [
      {
        date: "",
        kind: "airframe",
        description: "Range claim extended to 1500 km",
        source: STARTING_SOURCE,
      },
    ],
    counterpartIds: ["geran-2"],
    createdAt: WRITTEN,
    updatedAt: WRITTEN,
  },
  {
    id: "lancet-3",
    name: "Lancet-3",
    cyrillic: "Ланцет-3",
    aliases: ["Izdeliye 53", "Product 53"],
    domain: "Air",
    origin: "RU",
    operators: ["RU"],
    propulsion: "Electric",
    summary:
      "ZALA loitering munition with X-wing airframe, primary counter-battery precision strike asset.",
    specs: [
      s("speed", "Max speed", "km/h", [110]),
      s("range", "Range", "km", [40, 70]),
      s("payload", "Warhead", "kg", [3, 5]),
    ],
    rf: [
      { role: "video", band: "L", freqMHz: [868, 915] },
      { role: "uplink", band: "UHF", freqMHz: [433, 435] },
      { role: "gnss", band: "L1", freqMHz: [1575, 1602] },
    ],
    components: [
      { part: "Jetson TX2 module", manufacturer: "NVIDIA", origin: "US" },
      { part: "Camera module", manufacturer: "Sony", origin: "JP" },
    ],
    evolution: [
      {
        date: "",
        kind: "frequency",
        description: "Video link hopped 868 → 2.4 GHz on captured airframe",
        source: STARTING_SOURCE,
      },
    ],
    counterpartIds: ["warmate"],
    createdAt: WRITTEN,
    updatedAt: WRITTEN,
  },
  {
    id: "warmate",
    name: "Warmate",
    aliases: ["WB Warmate"],
    domain: "Air",
    origin: "PL",
    operators: ["UA"],
    propulsion: "Electric",
    summary: "Polish loitering munition supplied to Ukraine.",
    specs: [
      s("speed", "Max speed", "km/h", [150]),
      s("range", "Range", "km", [30, 40]),
      s("payload", "Warhead", "kg", [1.4]),
    ],
    rf: [
      { role: "video", band: "L", freqMHz: [868, 915] },
      { role: "gnss", band: "L1", freqMHz: [1575, 1576] },
    ],
    components: [{ part: "Datalink", manufacturer: "WB Electronics", origin: "PL" }],
    evolution: [],
    counterpartIds: ["lancet-3"],
    createdAt: WRITTEN,
    updatedAt: WRITTEN,
  },
  {
    id: "kvn-fiber",
    name: "KVN Fiber-Optic FPV",
    cyrillic: "КВН",
    aliases: ["Knyaz Vandal Novgorodsky", "Vandal"],
    domain: "Air",
    origin: "RU",
    operators: ["RU"],
    propulsion: "Electric",
    summary: "Fiber-optic tethered FPV immune to RF jamming; spool lengths increasing rapidly.",
    specs: [
      s("speed", "Max speed", "km/h", [100, 120]),
      s("range", "Range", "km", [10, 20]),
      s("fiber_spool", "Fiber spool length", "km", [10, 20, 15]),
      s("payload", "Payload", "kg", [2.5]),
    ],
    rf: [{ role: "video", band: "Fiber (no RF)", notes: "Immune to EW" }],
    components: [
      { part: "Optical fiber", manufacturer: "Chinese suppliers", origin: "CN" },
      { part: "Motors 2807", manufacturer: "T-Motor / clones", origin: "CN" },
    ],
    evolution: [
      {
        date: "",
        kind: "other",
        description: "Spool length claim extended to 20 km",
        source: STARTING_SOURCE,
      },
    ],
    counterpartIds: ["ua-fiber-fpv"],
    createdAt: WRITTEN,
    updatedAt: WRITTEN,
  },
  {
    id: "ua-fiber-fpv",
    name: "Ukrainian Fiber FPV",
    aliases: ["Optoviolokno FPV"],
    domain: "Air",
    origin: "UA",
    operators: ["UA"],
    propulsion: "Electric",
    summary: "Domestic fiber-optic FPV family produced by volunteer workshops.",
    specs: [
      s("range", "Range", "km", [10, 12]),
      s("fiber_spool", "Fiber spool length", "km", [10, 12]),
      s("payload", "Payload", "kg", [2]),
    ],
    rf: [{ role: "video", band: "Fiber (no RF)" }],
    components: [{ part: "Motors 2807", manufacturer: "Domestic + CN", origin: "UA" }],
    evolution: [
      {
        date: "",
        kind: "motor",
        description: "Swap to domestic 2807 motors",
        source: STARTING_SOURCE,
      },
    ],
    counterpartIds: ["kvn-fiber"],
    createdAt: WRITTEN,
    updatedAt: WRITTEN,
  },
  {
    id: "magura-v5",
    name: "Magura V5",
    cyrillic: "Магура",
    aliases: ["MAGURA"],
    domain: "Sea",
    origin: "UA",
    operators: ["UA"],
    propulsion: "Waterjet",
    summary:
      "Unmanned surface vessel credited with multiple Black Sea Fleet kills; now carries R-73 / FPV motherships.",
    specs: [
      s("speed", "Max speed", "km/h", [78, 80]),
      s("range", "Range", "km", [800, 1000]),
      s("payload", "Payload", "kg", [320]),
      s("missiles", "Air-defense missiles", undefined, [2]),
    ],
    rf: [
      { role: "uplink", band: "Satcom", notes: "Starlink terminal" },
      { role: "gnss", band: "L1", freqMHz: [1575, 1576] },
    ],
    components: [{ part: "Satcom terminal", manufacturer: "SpaceX", origin: "US" }],
    evolution: [
      {
        date: "",
        kind: "payload",
        description: "R-73 air-to-air missile launcher fitted",
        source: STARTING_SOURCE,
      },
    ],
    counterpartIds: ["katran-x"],
    createdAt: WRITTEN,
    updatedAt: WRITTEN,
  },
  {
    id: "katran-x",
    name: "Katran-X",
    cyrillic: "Катран-X",
    aliases: [],
    domain: "Sea",
    origin: "RU",
    operators: ["RU"],
    propulsion: "Outboard",
    summary: "Newly cataloged Russian strike USV prototype.",
    specs: [s("speed", "Max speed", "km/h", [70]), s("payload", "Payload", "kg", [300])],
    rf: [{ role: "uplink", band: "UHF", freqMHz: [433, 435] }],
    components: [],
    evolution: [
      { date: "", kind: "other", description: "First cataloged", source: STARTING_SOURCE },
    ],
    counterpartIds: ["magura-v5"],
    createdAt: WRITTEN,
    updatedAt: WRITTEN,
  },
  {
    id: "courier-ugv",
    name: "Kur'er UGV",
    cyrillic: "Курьер",
    aliases: ["Courier"],
    domain: "Land",
    origin: "RU",
    operators: ["RU"],
    propulsion: "Electric",
    installation: "Tracked",
    summary: "Small tracked UGV for logistics and mine-laying; seen with AGS-17 mount.",
    specs: [
      s("speed", "Max speed", "km/h", [15, 12]),
      s("payload", "Payload", "kg", [200]),
      s("jammers", "Onboard jammers", undefined, [1]),
    ],
    rf: [
      { role: "uplink", band: "ISM 900", freqMHz: [900, 930] },
      { role: "video", band: "S", freqMHz: [2400, 2483] },
    ],
    components: [{ part: "Radio", manufacturer: "Mesh radio (CN)", origin: "CN" }],
    evolution: [
      { date: "", kind: "payload", description: "Onboard jammer fitted", source: STARTING_SOURCE },
    ],
    counterpartIds: ["termit"],
    createdAt: WRITTEN,
    updatedAt: WRITTEN,
  },
  {
    id: "termit",
    name: "Termit UGV",
    cyrillic: "Терміт",
    aliases: [],
    domain: "Land",
    origin: "UA",
    operators: ["UA"],
    propulsion: "Electric",
    installation: "Tracked",
    summary: "Ukrainian tracked UGV for casualty evacuation and logistics.",
    specs: [
      s("speed", "Max speed", "km/h", [20]),
      s("payload", "Payload", "kg", [300]),
      s("range", "Range", "km", [20]),
    ],
    rf: [
      { role: "uplink", band: "ISM 900", freqMHz: [868, 928] },
      { role: "video", band: "S", freqMHz: [2400, 2483] },
    ],
    components: [],
    evolution: [],
    counterpartIds: ["courier-ugv"],
    createdAt: WRITTEN,
    updatedAt: WRITTEN,
  },
  {
    id: "tor-m2",
    name: "Tor-M2",
    cyrillic: "Тор-М2",
    aliases: ["SA-15 Gauntlet", "Tor-M2U", "Tor-M2KM"],
    domain: "Land",
    origin: "RU",
    manufacturer: "Almaz-Antey",
    operators: ["RU"],
    propulsion: "Diesel",
    installation: "Tracked SAM",
    summary:
      "Short-range tracked surface-to-air missile system, widely used against Shahed-type and fixed-wing UAVs.",
    specs: [
      s("engagement_range", "Engagement range", "km", [16]),
      s("detection_range", "Detection range", "km", [32]),
      s("target_altitude_max", "Engagement altitude", "km", [10]),
      s("target_altitude_min", "Min target altitude", "m", [10]),
      s("target_speed_max", "Target speed", "km/h", [2520]),
      s("target_channels", "Target channels", undefined, [4]),
    ],
    rf: [{ role: "unknown", band: "Search radar (G/H)", freqMHz: [4000, 8000], notes: "radar" }],
    components: [],
    evolution: [],
    counterpartIds: ["geran-2"],
    createdAt: WRITTEN,
    updatedAt: WRITTEN,
  },
  {
    id: "volnorez",
    name: "Volnorez",
    cyrillic: "Волнорез",
    aliases: [],
    domain: "Land",
    origin: "RU",
    operators: ["RU"],
    propulsion: "Vehicle power",
    installation: "Vehicle dome",
    summary:
      "Vehicle-mounted dome jammer fitted to tanks and APCs against FPV control and video links.",
    specs: [s("suppression_radius", "Suppression radius", "m", [600])],
    rf: [
      { role: "unknown", band: "Jammer 800–1020 MHz", freqMHz: [800, 1020], notes: "jammer" },
      { role: "unknown", band: "Jammer 2.4 GHz", freqMHz: [2400, 2500], notes: "jammer" },
    ],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: WRITTEN,
    updatedAt: WRITTEN,
  },
  {
    id: "edm4s-skywiper",
    name: "EDM4S SkyWiper",
    aliases: ["EDM4S", "SkyWiper"],
    domain: "Land",
    origin: "LT",
    manufacturer: "NT Service",
    operators: ["UA"],
    propulsion: "Battery",
    installation: "Handheld gun",
    summary: "Handheld directional anti-drone jammer donated in numbers to Ukraine.",
    specs: [
      s("effective_range", "Effective range", "km", [3, 5]),
      s("weight", "Weight", "kg", [6.5]),
    ],
    rf: [
      { role: "unknown", band: "Jammer 433 MHz", freqMHz: [433, 435], notes: "jammer" },
      { role: "unknown", band: "Jammer 915 MHz", freqMHz: [902, 928], notes: "jammer" },
      { role: "unknown", band: "Jammer 2.4 GHz", freqMHz: [2400, 2483], notes: "jammer" },
      { role: "unknown", band: "Jammer 5.8 GHz", freqMHz: [5725, 5875], notes: "jammer" },
      { role: "unknown", band: "GNSS jammer L1", freqMHz: [1570, 1610], notes: "jammer" },
    ],
    components: [],
    evolution: [],
    counterpartIds: [],
    createdAt: WRITTEN,
    updatedAt: WRITTEN,
  },
];

/**
 * Seeded systems that duplicate another entry, so SEED_DRONES must not offer them again.
 *
 * Adding a row to the seed list is one-directional by design (see
 * LocalDroneRepository.addMissingDefaults), so an install that already stored a duplicate keeps
 * it. This list is where a merge across the whole install is declared: "saab-giraffe-1x" was
 * merged into the import-created "giraffe-1x-12ac" on 2026-10-12, after an automatic re-add of
 * the late-seeded row undid that merge on every page load. Ids here are never re-added.
 */
export const RETIRED_SEED_IDS = ["saab-giraffe-1x"] as const;

/** Seed rows that are still wanted, i.e. the seed minus anything retired. */
export const ACTIVE_SEED_DRONES: Drone[] = SEED_DRONES.filter(
  (d) => !(RETIRED_SEED_IDS as readonly string[]).includes(d.id),
);
