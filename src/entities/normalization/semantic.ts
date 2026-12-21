/**
 * Counts of carried equipment. Only count wording resolves here - "cameras", "number of
 * engines", "onboard jammers" - because a label that merely mentions the noun is another
 * attribute: "camera type", "engine thrust", "antenna elements", "missiles received in 90 days".
 * Filing those under a count merged them into one disputed figure.
 */
const COUNTED: readonly [noun: string, semantic: string][] = [
  ["camera", "sensor.camera.count"],
  ["jammer", "ew.jammer.count"],
  ["missile", "payload.missile.count"],
  ["engine", "propulsion.engine.count"],
  ["launcher", "launcher.count"],
  ["rotor", "propulsion.rotor.count"],
  ["antenna", "sensor.antenna.count"],
  ["bomb", "payload.bomb.count"],
];

function countSemantic(k: string, lab: string): string | undefined {
  for (const [noun, semantic] of COUNTED) {
    if ([`${noun}s`, `${noun}_count`, `number_of_${noun}s`, `num_${noun}s`].includes(k))
      return semantic;
    // "net_launchers_quantity": a stated quantity of the noun, whatever qualifies it.
    if (new RegExp(`(?:^|_)${noun}s?_(?:count|quantity)$`).test(k)) return semantic;
    // "Number of (net) launchers", or the plural on its own with at most one qualifier.
    if (
      new RegExp(`^(?:number|no\\.?) of\\s+(?:[\\w-]+\\s+)?${noun}s?\\b`, "i").test(lab) ||
      new RegExp(`^(?:[\\w-]+\\s+)?${noun}s$`, "i").test(lab)
    )
      return semantic;
  }
  return undefined;
}

/** Canonical measurement id, or the original key when nothing in the seed table matches. */
export function semanticKeyFor(key: string, label = ""): string {
  const k = key
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/_(km|m|kmh|kg|w|l)$/, "")
    // "_min" is minutes only after a time word ("endurance_min"); in "altitude_min" or
    // "speed_min" it is the minimum, and stripping it read a minimum as the maximum.
    .replace(/^(.*(?:endurance|time|duration|loiter|flight|runtime|battery).*)_min$/, "$1");
  const lab = label.trim();

  // A load factor is a ratio of acceleration to gravity, not a mass. Its labels are narrow on
  // purpose: a bare "g" or "max G" anywhere else would be read as the load factor.
  if (
    k === "g_load" ||
    k === "g_max" ||
    k === "max_g" ||
    k === "g_limit" ||
    k === "load_factor" ||
    k === "max_load_factor" ||
    /\bg[- ]load\b|\bload factor\b|\bmax(?:imum)? g\b|\bg[- ]limit\b|normal acceleration limit/i.test(
      lab,
    )
  )
    return "maneuver.load_factor_max";

  // Counter-drone envelopes first: "effective range" / "target speed" must not fall into the
  // vehicle's own range or speed.
  if (
    k === "engagement_range" ||
    k === "suppression_radius" ||
    k === "effective_range" ||
    /engagement range|kill range|suppression radius|jamming radius|effective range/i.test(lab)
  )
    return "range.engagement";
  if (k === "detection_range" || /detection range/i.test(lab)) return "range.detection";
  if (k === "target_altitude_max" || /engagement altitude|max(?:imum)? target altitude/i.test(lab))
    return "altitude.target_max";
  if (k === "target_altitude_min" || /min(?:imum)? target altitude/i.test(lab))
    return "altitude.target_min";
  if (k === "target_speed_max" || /target speed/i.test(lab)) return "speed.target_max";
  if (k === "jamming_power" || k === "output_power" || /jamming power|output power/i.test(lab))
    return "power.rf";
  if (k === "engine_power" || /engine power/i.test(lab)) return "power.engine";
  if (k === "distributable_power" || /distributable power/i.test(lab)) return "power.distributable";
  if (k === "laser_power" || /laser power/i.test(lab)) return "power.laser";
  if (k === "target_channels" || /target channels/i.test(lab)) return "capacity.target_channels";
  if (k === "fuel_capacity" || /fuel capacity|internal fuel/i.test(lab)) return "capacity.fuel";

  if (k === "fiber_spool" || k === "spool_length" || /spool/i.test(lab)) return "range.fiber_spool";
  if (
    k === "operational_range" ||
    k === "cruise_range" ||
    k === "environmental_operational_range" ||
    k === "range_on_land" ||
    k === "range_on_water" ||
    /operational range|cruise range|environmental operational range|range on (?:land|water)/i.test(
      lab,
    )
  )
    return "range.operational";
  if (
    k === "practical_range" ||
    k === "instrumented_range" ||
    /practical range|instrumented range/i.test(lab)
  )
    return "range.max";
  if (k === "combat_range" || /combat range/i.test(lab)) return "range.combat";
  if (k === "ferry_range" || /ferry range/i.test(lab)) return "range.ferry";
  if (k === "strike_range_high" || /strike range high/i.test(lab)) return "range.strike_high";
  if (k === "strike_range_low" || /strike range low/i.test(lab)) return "range.strike_low";
  if (k === "remote_control_range" || /remote control range/i.test(lab))
    return "range.remote_control";
  if (k === "ballistic_intercept_range" || /ballistic intercept range/i.test(lab))
    return "range.intercept_ballistic";
  if (k === "tbm_intercept_range" || /tbm intercept range/i.test(lab)) return "range.intercept_tbm";
  if (k === "max_range" || k === "maximum_range" || k === "range_max") return "range.max";
  // The key normalizer strips a trailing "_min" (e.g. "range_min" → "range"), so catch it
  // on the original key before it collides with a bare "range".
  if (key === "range_min" || /range_min$/i.test(key)) return "range.min";
  if (k === "min_range" || k === "minimum_range" || k === "range_min") return "range.min";
  if (k === "combat_radius" || /combat radius/i.test(lab)) return "range.combat_radius";
  if (
    k === "link_range" ||
    k === "control_range" ||
    k === "communication_range" ||
    k === "control_link_range" ||
    /link range|communication range|control link|line[- ]of[- ]sight|transmission range/i.test(lab)
  )
    return "range.link";
  if (k === "range" && /\bradius\b/i.test(lab)) return "range.combat_radius";
  // A bare "range" is how far the system reaches - "Дальность", "Flight range", "Range (one way)"
  // - unless the label says it is something narrower: a distance seen once ("observed range to
  // Lviv"), a round trip, or a minimum.
  if (
    k === "max_range" ||
    k === "maximum_range" ||
    (k === "range" && !/observed|round[- ]trip|\bmin(?:imum)?\b/i.test(lab))
  )
    return "range.max";

  if (k === "dive_speed" || /\bdive\b/i.test(lab)) return "speed.dive";
  if (
    k === "max_speed" ||
    k === "speed_max" ||
    k === "top_speed" ||
    (k === "speed" && /\b(?:max(?:imum)?|top)\b/i.test(lab))
  )
    return "speed.max";
  if (
    k === "cruise_speed" ||
    k === "speed_cruise" ||
    k === "cruising_speed" ||
    /cruis(?:e|ing) speed/i.test(lab) ||
    (k === "speed" && /\bcruis(?:e|ing)\b/i.test(lab))
  )
    return "speed.cruise";
  // A speed the report gave without saying top or cruise ("Speed", "Flight speed"). Its own
  // attribute: filed as cruise it was wrong far more often than right. "High-speed loitering
  // missile" is a description, not a speed.
  if (
    (k === "speed" || k === "flight_speed" || k === "average_speed") &&
    !/high[- ]speed|\bmin(?:imum)?\b/i.test(lab)
  )
    return "speed.stated";

  if (k === "service_ceiling" || /service ceiling/i.test(lab)) return "altitude.service_ceiling";
  if (
    k === "max_altitude" ||
    k === "altitude_max" ||
    k === "max_operating_altitude" ||
    (k === "altitude" && /\bmax(?:imum)?\b/i.test(lab))
  )
    return "altitude.max";
  if (k === "altitude" && /recommended/i.test(lab)) return "altitude.recommended";
  // A bare "altitude" is the airframe's own ceiling; a stated minimum keeps its own key.
  if (k === "altitude" && !/min(?:imum)?\b/i.test(lab)) return "altitude.max";

  if (
    k === "warhead" ||
    k === "warhead_mass" ||
    k === "warhead_max" ||
    k === "max_warhead" ||
    (k === "payload" && /warhead/i.test(lab))
  )
    return "payload.warhead";
  if (k === "payload_mass" || /payload mass/i.test(lab)) return "payload.mass";
  if (
    k === "max_payload" ||
    k === "payload_weight" ||
    k === "payload_weight_kg" ||
    // By key alone it is the capacity, so a "payload" row of the same meaning folds into it; a label
    // that says something else ("Payload type") still decides.
    (k === "payload_capacity" && !lab.trim()) ||
    ((k === "payload" || k === "payload_capacity") &&
      (/^(?:(?:combat|mission) )?payload$|^вантажність$/iu.test(lab) ||
        /capacity/i.test(lab) ||
        /max(?:imum)? payload|payload weight/i.test(lab)))
  )
    return "payload.capacity";
  if (k === "weight_mtow" || k === "mtow" || /maximum takeoff|mtow/i.test(lab))
    return "weight.mtow";
  if (k === "weight_empty" || k === "empty_weight" || /empty weight|dry weight/i.test(lab))
    return "weight.empty";
  if (k === "weight_launch" || k === "launch_weight" || /launch weight/i.test(lab))
    return "weight.launch";
  if (
    k === "weight" ||
    k === "system_weight" ||
    k === "total_mass" ||
    k === "mass" ||
    k === "weight_gross" ||
    /(?:^|\\s)weight$|total mass/i.test(lab)
  )
    return "weight.total";

  if (k === "unit_cost" || k === "unit_price" || k === "cost" || /unit cost|price/i.test(lab))
    return "cost.unit";
  if (k === "endurance" || k === "flight_time" || /endurance|flight time/i.test(lab))
    return "endurance.flight";
  // How the system is guided, not anything that mentions navigation ("navigation capability"
  // was a GPS-jamming observation, not a guidance system).
  if (k === "guidance" || k.startsWith("guidance_") || /^guidance\b/i.test(lab))
    return "guidance.system";
  const counted = countSemantic(k, lab);
  if (counted) return counted;

  // Production is a rate per month, not a stock. "Deployed" is a stock: a plain count of units.
  if (
    k === "production_rate" ||
    k === "production_rate_monthly" ||
    k === "monthly_production" ||
    k === "production_per_month" ||
    k === "units_per_month" ||
    k === "output_per_month" ||
    /\b(?:production|output) rate\b|\bmonthly production\b|\b(?:units|output|production) per month\b/i.test(
      lab,
    )
  )
    return "production.rate_monthly";
  if (
    k === "deployed_units" ||
    k === "units_deployed" ||
    k === "deployed_systems" ||
    k === "systems_deployed" ||
    k === "deployed_count" ||
    /^(?:number of )?deployed (?:units|systems|airframes|drones)$|^(?:units|systems|airframes|drones) deployed$/i.test(
      lab,
    )
  )
    return "inventory.deployed_count";

  if (k === "length" || k === "loa" || /^length$/i.test(lab) || /overall length/i.test(lab))
    return "dimension.length";
  if (k === "diameter" || /^diameter$/i.test(lab)) return "dimension.diameter";
  if (k === "wingspan" || k === "span" || /wingspan|wing span/i.test(lab))
    return "dimension.wingspan";
  if (k === "height" || /^height$/i.test(lab) || /overall height/i.test(lab))
    return "dimension.height";
  if (k === "width" || /^width$/i.test(lab)) return "dimension.width";
  if (k === "beam" && /beam/i.test(lab)) return "dimension.width";
  if (k === "draft" || /^draft$/i.test(lab)) return "dimension.depth";
  if (k === "caliber" || /caliber|calibre/i.test(lab)) return "dimension.caliber";

  // Collapse long-tail variants of counter-drone envelopes to their family.
  if (k.startsWith("detection_range_")) return "range.detection";
  if (k.startsWith("engagement_range_")) return "range.engagement";

  return key;
}

export function canonicalUnitForSemantic(semantic: string): string | undefined {
  // A count has no unit. "payload.missile.count" took the kilogram of every other "payload."
  // semantic, and the verifier then passed "650 missiles" as a mass.
  if (semantic.endsWith(".count")) return undefined;
  // A load factor is in g of acceleration, its own token (see LOAD_FACTOR_UNIT in units.ts).
  if (semantic.startsWith("maneuver.load_factor")) return "g_load";
  if (semantic.startsWith("production.rate")) return "units/month";
  // A deployed count is a plain number of systems; a unit would invent a dimension for it.
  if (semantic.startsWith("inventory.")) return undefined;
  // A calibre is written in millimetres; "0.24 m" for a 240 mm mortar reads as nobody writes it.
  if (semantic === "dimension.caliber") return "mm";
  if (semantic.startsWith("dimension.")) return "m";
  if (semantic.startsWith("range.") || semantic.startsWith("altitude.")) return "km";
  if (semantic.startsWith("speed.")) return "km/h";
  if (semantic.startsWith("payload.") || semantic.startsWith("weight.")) return "kg";
  if (semantic.startsWith("endurance.")) return "min";
  if (semantic.startsWith("power.")) return "W";
  if (semantic === "capacity.fuel") return "l";
  if (semantic === "cost.unit") return undefined;
  return undefined;
}
