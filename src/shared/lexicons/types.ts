/**
 * One language's vocabulary for the heuristic extractors. Every entry is a regex fragment (no
 * capturing groups) so a lexicon can express inflection ("міл[ьл]ярд") without code. Adding a
 * language means adding one object of this shape and registering it in ./index.ts - no
 * extractor changes.
 */
export type MoneyScale = "thousand" | "million" | "billion" | "trillion";

/** Equipment the counted-noun reader files as `<noun>s` ("4 jammers" → `jammers`). */
export type CountedNoun = "jammer" | "camera" | "missile" | "rotor" | "antenna" | "bomb";

/** Guidance and navigation modes, by the canonical name the `guidance` claim stores. */
export type GuidanceMode =
  "GPS" | "GNSS" | "INS" | "inertial" | "terrain matching" | "visual navigation" | "fiber optic";

export interface Lexicon {
  /** ISO-ish language tag, for diagnostics only. */
  lang: string;
  money: {
    /** Magnitude words/suffixes after a number, by scale: "billion", "млрд", "miljarder". */
    magnitudes: Record<MoneyScale, string[]>;
    /** Currency written as a word or code after the number, by ISO 4217 code. */
    currencies: Partial<Record<string, string[]>>;
    /** One token carrying both magnitude and currency ("mkr" = million SEK). */
    compounds?: Array<{ word: string; scale: MoneyScale; currency: string }>;
    /** Cues that a clause states a per-unit price. */
    unitPriceCues: string[];
    /** What follows the amount and makes it the price of one ("apiece", "per missile"). */
    perUnitCues: string[];
    /** What follows the amount and makes it the price of something else ("per share", "per hour"). */
    perOtherCues: string[];
    /** Cues that a clause states a programme / contract total, never a unit price. */
    totalCues: string[];
  };
  units: {
    km: string[];
    m: string[];
    kg: string[];
    hours: string[];
    minutes: string[];
    kmh: string[];
    watt: string[];
    kilowatt: string[];
    /** Volume: fuel tank / capacity. */
    liters: string[];
    /** Speed in metres per second, stated for missiles and interceptors. */
    mps: string[];
    /** Speed in knots ("42 kn", "45 вузлів"). */
    knots: string[];
    /** Distance in nautical miles. */
    nmi: string[];
    /** Speed in miles per hour. */
    mph: string[];
    /**
     * Mass in pounds. Its own unit: read as "kg" the figure kept its number and lost its unit, so
     * "4.41 lb" was stored as 4.41 kg (found by the known-answer probes, 2026-12-13).
     */
    lb: string[];
    /** Metric tonnes. Not a bare English "ton", which may be the short ton (907 kg). */
    tonne: string[];
    /** Small lengths and feet; each stays its own unit and normalization converts it. */
    cm: string[];
    mm: string[];
    ft: string[];
    /** Hull and tube diameters. */
    inch: string[];
    /** Spelled out only: a bare "g" is also a load factor. */
    gram: string[];
    /** Distance in statute miles; nautical miles are `nmi`. */
    miles: string[];
    /** Speed as a Mach number ("2.5 Mach", "2,5 Махов"). */
    mach: string[];
    /** Endurance in days ("3 days", "3 діб"). */
    days: string[];
  };
  /**
   * Numbers written as words before a unit ("seven hours", "до трьох годин"), every case form a
   * figure takes. Literal words, not regex fragments. Not "hundred": "two hundred" is not 100.
   */
  numberWords: Record<string, number>;
  /** Words between the two ends of a span ("20 to 30"). An "and" counts only after "between". */
  spanTo: string[];
  /** The bound written before a figure that is itself the maximum ("up to"). */
  upTo: string[];
  /**
   * Verbs that link a property to its figure over a longer gap ("the range, the maker says, is"),
   * as whole words or word starts closed by the fragment itself.
   */
  links: string[];
  /**
   * What a system does with a distance, a load or a time, read by extractors/frames.ts: "can carry
   * up to 200 kg", "здатний уражати цілі на відстані до 40 км". Finite and infinitive forms that
   * state an ability; a past tense reports an event and is left out.
   */
  verbs: {
    /** Hits something on the ground: the reach is the system's own range. */
    strike: string[];
    /** Takes something out of the air: the reach is its engagement range. */
    engage: string[];
    detect: string[];
    travel: string[];
    control: string[];
    carry: string[];
    /** Followed by a duration. */
    stay: string[];
  };
  /** Words before a verb that make it an ability ("can", "здатний", "способен"). */
  can: string[];
  /** Words right before a figure that make it a limit ("up to", "понад", "свыше"). */
  limit: string[];
  /** What flies: a strike on one of these is an engagement. */
  airTarget: string[];
  /** What does not: an engagement of one of these is the system's own reach. */
  groundTarget: string[];
  /** "Distance" as reports write a reach ("over a distance of up to 15 km"). */
  distance: string[];
  /** Right after a figure: it is measured from a place, so it is not a reach ("20 km from Lviv"). */
  fromPlace: string[];
  /** Spec cue phrases, by spec. Each list is matched shortly before the number. */
  /**
   * Words that make a count a rate rather than a total ("350 per month", "в сутки"), for activity
   * figures (entities/drone/activity.ts). Only unambiguous ones: "a month" is also "a month ago".
   */
  rates: { day: string[]; week: string[]; month: string[]; year: string[] };
  cues: {
    speed: string[];
    /**
     * Stated top speed ("maximum speed", "can fly up to"). Read apart from `speed`, which is filed
     * as cruise: a top speed read as cruise was a wrong figure on the right system.
     */
    maxSpeed: string[];
    /** Top and cruise speed as the noun after the figure ("the 100 km/h optimal cruise speed"). */
    maxSpeedAfter: string[];
    cruiseSpeedAfter: string[];
    /** Stated cruise speed ("cruises at", "крейсерська швидкість"). */
    cruiseSpeed: string[];
    range: string[];
    /** Range as the noun after its figure ("a 750 km range", "180 км дальности"). */
    rangeAfter: string[];
    /** How far the control or data link reaches: not how far the system flies. */
    linkRange: string[];
    /** Out and back: "combat radius", "радіус дії". */
    combatRadius: string[];
    endurance: string[];
    /** Endurance after its figure ("60 minutes of flight time"). */
    enduranceAfter: string[];
    altitude: string[];
    /** The height something is done at: the flight's or the target's, by the sentence's verb. */
    altitudeAt: string[];
    /**
     * An altitude that can only be the system's own flight. Metres and feet are read behind these
     * alone: "at an altitude of 300 m" is as often where something happened.
     */
    flightAltitude: string[];
    /**
     * Verbs of striking something, as word starts: a ceiling or range in their sentence may be the
     * target's. Not the noun for an interceptor, whose ceiling is its own.
     */
    engages: string[];
    /** The target itself, as a word: a bare "высотой 5 км" in its sentence is the target's height. */
    target: string[];
    wingspan: string[];
    payload: string[];
    /** The load after its figure ("a 200-pound payload", "до 65 кг корисного навантаження"). */
    payloadAfter: string[];
    warhead: string[];
    /** Ground robots: load / towing capacity. */
    ugvLoad: string[];
    /** Ground robots: battery / operating time. */
    ugvOperatingTime: string[];
    /** Surface vessels: hull draft ("0.8 m draft", "осадка 0,8 м"). */
    usvDraft: string[];
    /** Jammers: radiated output power. */
    jammingPower: string[];
    /** Jammers / handhelds: suppression or effective defeat radius. */
    suppressionRadius: string[];
    /** SHORAD: engagement (kill) range. */
    engagementRange: string[];
    /** Radars / detectors: detection range. */
    detectionRange: string[];
    /** SHORAD: highest target altitude it can engage. */
    targetAltitude: string[];
    /** SHORAD: fastest target it can engage. */
    targetSpeed: string[];
    /** SHORAD: simultaneous target channels. */
    targetChannels: string[];
    /** Fuel tank / fuel capacity (liters). */
    fuelCapacity: string[];
    /** Dimension: length. */
    length: string[];
    /** Dimension: height. */
    height: string[];
    /** Dimension: width. */
    width: string[];
    /** Dimension: diameter. */
    diameter: string[];
    /** Weight: maximum takeoff weight. */
    weightMtow: string[];
    /** Weight: empty / dry mass. */
    weightEmpty: string[];
    /** Weight: launch mass. */
    weightLaunch: string[];
    /** Weight without saying which ("Weight: 6.5 tonnes", "масою 12 кг"). */
    weightTotal: string[];
  };
  /**
   * Systems so common that reports write them as words, in small letters ("шахеди", "мавики"), as
   * word starts. Any other catalogue name in small letters is taken for the ordinary word it is.
   */
  nicknames: string[];
  /** Speeds that are a rule's or a radio link's, not a system's (extractors/limits.ts). */
  speedLimits: {
    /** What sets a speed ("limit", "обмеження", "порог"), with the verbs of setting it. */
    limits: string[];
    /** Whose speed it is ("its speed is limited"). */
    own: string[];
    /** What of a system limits it ("limited by the engine"). */
    ownParts: string[];
    /** What stops working at a speed: a connection, a terminal. */
    links: string[];
    lost: string[];
    /** The system moving, so that a speed after it is the system's. */
    moves: string[];
    /** What makes the movement a condition: "when", "якщо". */
    when: string[];
  };
  /**
   * Vocabulary of the observation readers (extractors/observations.ts) and the fiber-spool claim.
   * A list may be empty where the English entry already covers the language (acronyms like GPS).
   */
  observations: {
    /** Counted equipment nouns, every inflection a number can stand before ("5 ракет"). */
    counted: Record<CountedNoun, string[]>;
    /**
     * Words in the 40 characters before a count that make it an attack or procurement tally, not
     * a system's spec ("launched 167 missiles overnight"). Matched as word starts.
     */
    tallyCues: string[];
    /** Words before a count of missiles or bombs that put them on the system ("armed with"). */
    carriedCues: string[];
    guidance: Record<GuidanceMode, string[]>;
    /** Whole words up to 24 characters before "GPS" that say it is absent ("without", "без"). */
    gpsAbsent: string[];
    /** Words right after "GPS" that make it a threat, not a mode ("GPS jamming", "GPS-denied"). */
    gpsThreat: string[];
    /** Camera kinds and the camera noun ("thermal camera", "тепловізійна камера"). */
    sensors: { thermal: string[]; eo: string[]; camera: string[] };
    /** Lower-case phrases right before a named engine or motor ("powered by", "двигун"). */
    propulsion: string[];
    /** What follows a length in km to make it a fiber spool ("30 km of fiber"). */
    fiberSpool: string[];
  };
  /**
   * Attribution: phrases that precede the name of the outlet a post takes its content from
   * ("according to", "по данным"), and the generic non-sources that never name one ("officials",
   * "источники"). Regex fragments, matched case-insensitively; the name that follows is read
   * apart, so a capital letter decides what is a name.
   */
  attribution: { cues: string[]; generic: string[] };
  /**
   * Instruction-shaped text aimed at a model, as literal lower-case phrases (not regex fragments).
   * Read by entities/dispatch/injection-scan.ts, which only flags a post and never hides it.
   */
  injection: { phrases: string[] };
}
