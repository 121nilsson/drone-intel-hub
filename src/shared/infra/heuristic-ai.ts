import type { Domain, Drone, Extraction, SystemExtraction } from "@/entities/drone/types";
import type { BriefingSummarizer, IntelExtractor } from "@/shared/contracts/ai";
import { getActiveRuleSnapshot, type RuleSnapshot } from "@/shared/contracts/rules";
import { catalogNames } from "@/entities/drone/catalog-names";
import { isEngineMisread, systemNameKeys } from "@/entities/drone/named-part";
import { extractFacts, extractRfBands, resolveSystems } from "./heuristics";
import { clausesOf } from "./heuristics/attribution";

/**
 * Local heuristic IntelExtractor. Orchestration only: names live in ./heuristics/names,
 * facts in ./heuristics/facts and its extractors, vocabulary in @/shared/lexicons.
 */
export {
  detectNames,
  extractContractValue,
  extractPrice,
  extractUnitPrice,
  mentions,
  mentionsName,
  resolveSystems,
} from "./heuristics";

function scan(raw: string, catalog: Drone[], deep: boolean, rules?: RuleSnapshot): Extraction {
  const t = raw.toLowerCase();
  // What the engine rule took for an engine and is the aircraft (named-part.ts). The catalogue's names are only read when the rule found something.
  let keys: ReadonlySet<string> | undefined;
  const read = (text: string) => {
    const found = extractFacts(text, rules);
    if (found.components.length) {
      keys ??= systemNameKeys(catalog);
      const systems = keys;
      found.components = found.components.filter((c) => !isEngineMisread(c, systems));
    }
    return found;
  };
  const facts = read(raw);
  const specs = facts.specs;
  const rfBands = extractRfBands(raw);
  const domain: Domain | undefined = /usv|boat|naval|sea drone|maritime|катер|човен|морськ/.test(t)
    ? "Sea"
    : /ugv|tracked|ground robot/.test(t)
      ? "Land"
      : /uav|fpv|drone|loitering|wing|interceptor|bomber/.test(t)
        ? "Air"
        : undefined;
  const origin =
    /russia|russian|(?<!\p{L})(?:росс?и[ийяюес]|росс?і[йяюїєс]|рос\.|рособорон|ростех|росгвард)|москва/u.test(
      t,
    )
      ? "RU"
      : /ukraine|(?<!\p{L})укр(?:а[иї]н|оборон|спец|зал[иі]з|\.)/u.test(t)
        ? "UA"
        : /iran|иран/.test(t)
          ? "IR"
          : /china|китай/.test(t)
            ? "CN"
            : /turkey|türkiye|turkiye|турция/.test(t)
              ? "TR"
              : /israel/.test(t)
                ? "IL"
                : undefined;

  const systems = resolveSystems(raw, catalog, rules?.stopwords, rules?.aliases);
  const matched = systems.filter((s) => s.matchId);
  const novel = systems.filter((s) => !s.matchId);
  // Single unambiguous catalog match only when no new/variant system is the subject
  const matchId = matched.length === 1 && novel.length === 0 ? matched[0]!.matchId : undefined;
  const primary = novel[0] ?? matched[0];

  let confidence =
    0.2 +
    specs.length * 0.1 +
    (domain ? 0.1 : 0) +
    (matchId ? 0.3 : 0) +
    (rfBands.length ? 0.08 : 0);
  if (systems.length > 1) confidence -= 0.1;
  if (deep) confidence += 0.1;
  confidence = Math.max(0.05, Math.min(0.97, confidence));
  const variants = novel
    .filter((s) => s.variantOf)
    .map((s) => `${s.name} (variant of ${s.variantOf})`);
  // A matched system goes by any of its names: "Shahed-136" in one sentence, "Geran-2" in the next.
  const byId = new Map(catalog.map((d) => [d.id, d]));
  const contexts = clausesOf(
    raw,
    systems.map((x) => {
      const entry = x.matchId ? byId.get(x.matchId) : undefined;
      return entry
        ? { names: [x.name, ...catalogNames(entry)], entry, sure: true }
        : { names: [x.name], sure: /\d/.test(x.name) };
    }),
  );
  const systemExtractions: SystemExtraction[] = systems.map((system, i) => {
    const context = contexts[i]!;
    const local = context
      ? read(context)
      : { specs: [], payloads: [], sensors: [], components: [], guidance: [] };
    return {
      ...system,
      specs: systems.length === 1 ? specs : local.specs,
      rfBands: systems.length === 1 ? rfBands : extractRfBands(context),
      payloads: systems.length === 1 ? facts.payloads : local.payloads,
      sensors: systems.length === 1 ? facts.sensors : local.sensors,
      components: systems.length === 1 ? facts.components : local.components,
      guidance: systems.length === 1 ? facts.guidance : local.guidance,
      confidence: Math.max(0.05, Math.min(0.97, confidence - (systems.length > 1 ? 0.1 : 0))),
      rationale: context
        ? "Facts attributed from the clause naming this system."
        : "Identity detected; facts require attribution.",
    };
  });
  return {
    ...(primary ? { name: primary.name } : {}),
    aliases: [],
    ...(domain ? { domain } : {}),
    ...(origin ? { origin } : {}),
    operators: origin ? [origin] : [],
    specs,
    rfBands,
    systems,
    systemExtractions,
    components: facts.components,
    payloads: facts.payloads,
    sensors: facts.sensors,
    guidance: facts.guidance,
    ...(matchId ? { matchId } : {}),
    confidence,
    rationale: `${deep ? "Tier 2 reasoning" : "Tier 1 screening"}: ${systems.length} system(s) detected, ${specs.length} specs, ${rfBands.length} RF refs${matchId ? `, matched ${matchId}` : ""}${variants.length ? `; new variant: ${variants.join(", ")}` : ""}.`,
    metadata: {
      schemaVersion: 2,
      engine: "heuristic",
      analyzedAt: new Date().toISOString(),
    },
  };
}

/** Catalog copy with dynamic aliases; aliases for deleted/merged ids simply find no drone. */
function withRuleAliases(catalog: Drone[], rules: RuleSnapshot): Drone[] {
  if (!rules.aliases.size) return catalog;
  return catalog.map((d) => {
    const extra = rules.aliases.get(d.id);
    return extra?.length ? { ...d, aliases: [...d.aliases, ...extra] } : d;
  });
}

export class HeuristicExtractor implements IntelExtractor {
  readonly label: string;
  constructor(
    readonly tier: 1 | 2,
    private readonly rules?: RuleSnapshot,
  ) {
    this.label = tier === 1 ? "Local screener" : "Local deep matcher";
  }
  /** Rules: per-call option, else constructor snapshot, else the process-wide active one. */
  async extract(
    raw: string,
    catalog: Drone[],
    _context?: Extraction,
    options?: { rules?: RuleSnapshot },
  ) {
    const rules = options?.rules ?? this.rules ?? getActiveRuleSnapshot();
    return scan(raw, withRuleAliases(catalog, rules), this.tier === 2, rules);
  }
}

export class HeuristicSummarizer implements BriefingSummarizer {
  async summarize(context: string) {
    return `Automated digest (local engine — connect an AI provider in Settings for narrative analysis).\n\n${context}`;
  }
}
