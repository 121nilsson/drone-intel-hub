import type {
  Drone,
  ExtractedSpec,
  Extraction,
  PayloadObservation,
  SensorObservation,
  SupplyComponent,
  SystemExtraction,
} from "@/entities/drone/types";
import type { RuleSnapshot } from "@/shared/contracts/rules";
import {
  BRIEFING_SUMMARY_SYSTEM,
  ProviderOutageError,
  type Adjudicator,
  type AIProviderSettings,
  type BriefingSummarizer,
  type ContradictionAdjudicator,
  type IntelExtractor,
  type RequoteItem,
  type RequoteReply,
} from "@/shared/contracts/ai";
import { chatCompletion } from "./ai-proxy.functions";
import type { ChatResult, ChatTransport } from "./ai-proxy.server";
import { parseModelJson } from "./model-json";
import {
  AIExtractionSchema,
  EXTRACTION_PROMPT_HASH,
  EXTRACTION_PROMPT_VERSION,
  EXTRACTION_SCHEMA_VERSION,
  countReplyItems,
} from "@/shared/contracts/extraction.schema";
import { mentionsName } from "./heuristic-ai";
import { preferredKeys } from "@/entities/drone/spec-key-healing";
import { promptObservations } from "@/entities/drone/prompt-observations";
import extractionPrompt from "@/shared/contracts/extraction-prompt.json";
import { UNTRUSTED_RULE, untrusted } from "./untrusted-text";
import { anchoredExcerpt, mentionExcerpt } from "./report-excerpt";
import type { HintsForPost } from "@/entities/drone/extraction-hints";

const EXTRACT_SYS = extractionPrompt.system;

/**
 * The spec keys the catalogue already uses most, offered to the extractor so a figure is filed
 * under one of them instead of a new spelling of it. In the user part of the prompt, so the
 * versioned system prompt is untouched.
 */
function keyHint(catalog: readonly Drone[]): string {
  const keys = preferredKeys(catalog);
  return keys.length
    ? `Spec keys already in use (use one of these when the figure is that measurement; do not invent a spelling variant of one):
${keys.join(", ")}

`
    : "";
}
/**
 * Asks for the passage behind a maker and a parent, which the graph of links draws a line on. In the
 * user part of the prompt, as the spec keys are: a new version of the system prompt has the whole
 * archive read again (pipeline-version.ts), and that is the owner's decision.
 */
const LINK_QUOTES = `Wherever you give a manufacturer, also give manufacturerEvidence beside it, and wherever you give a variantOf, variantOfEvidence: the shortest passage of the report that names the system and states its maker, or what it is a variant of, copied character for character. null when no passage states it; never your own words.`;

/**
 * How much of a stored report the AI extractor reads. Storage keeps more (see
 * `article.server.ts`), so the heuristic and later jobs see the whole post; this is the prompt
 * budget, kept explicit so raising storage cannot silently multiply the token cost of every
 * escalated call. The pipeline's evidence check still searches the full stored text.
 */
const EXTRACT_PROMPT_CHARS = 30_000;

/**
 * The repair call (see `requote` and the evidence brake). Constant here, not in
 * extraction-prompt.json: the extraction prompt is versioned and hashed, and a repair is not an
 * extraction.
 */
const REQUOTE_SYS =
  'You copy passages from a report. You get TEXT and numbered ITEMS. Each item names an attribute and a value that the report may state, with a quote that did NOT match the TEXT. For each item, find the passage in TEXT that states that value for that attribute and copy it character for character, exactly as written in TEXT: no edits, no translation, no added words. If TEXT does not state the value, answer null. Reply in json: {"quotes":[{"ref":"<item ref>","quote":"<exact passage copied from TEXT>" | null}]} with one entry per item. ' +
  UNTRUSTED_RULE;

/** A failed call as an exception, typed so a queue can tell a provider outage from a bad post. */
function failure(r: Extract<ChatResult, { ok: false }>): Error {
  return r.outage
    ? new ProviderOutageError(r.error, r.budgetRetryAt, r.oversized, r.loopSpent)
    : new Error(r.error);
}

export class OpenAICompatibleExtractor implements IntelExtractor {
  readonly label: string;
  /**
   * `chat` is injected so the same extractor works in both contexts: the browser passes the
   * server-function bridge (keeps the key off the client), while a scheduled task passes
   * `chatCompletionOnce` because server functions have no context outside a request.
   */
  constructor(
    readonly tier: 1 | 2,
    private cfg: AIProviderSettings,
    private chat: ChatTransport = (i) => chatCompletion({ data: i }),
    /**
     * The extraction hints for a post (entities/drone/extraction-hints.ts). Only the server's
     * sync and the probes pass it: the sentences come from a closed set in code, chosen by the
     * post's language and a hash of its text, never from the post.
     */
    private hints?: (raw: string) => HintsForPost | undefined,
  ) {
    this.label = tier === 1 ? cfg.tier1Model : cfg.tier2Model;
  }
  async extract(
    raw: string,
    catalog: Drone[],
    context?: Extraction,
    _options?: { rules?: RuleSnapshot },
  ): Promise<Extraction> {
    const named = catalog.filter((d) =>
      [d.name, d.cyrillic ?? "", ...d.aliases].some((name) => mentionsName(raw, name)),
    );
    const stems = new Set(
      [...raw.matchAll(/\b([\p{L}]{3,})-\p{N}+\w*\b/giu)].map((m) => m[1]!.toLowerCase()),
    );
    const likely = catalog.filter((d) =>
      [d.name, ...d.aliases].some((name) => stems.has(name.split("-")[0]!.toLowerCase())),
    );
    const shortlist = [...new Map([...named, ...likely].map((d) => [d.id, d])).values()].slice(
      0,
      30,
    );
    const index = shortlist
      .map((d) => `${d.id}: ${[d.name, d.cyrillic, ...d.aliases].filter(Boolean).join(" / ")}`)
      .join("\n");
    const hints = this.hints?.(raw);
    const observations = context && promptObservations(context);
    const r = await this.chat({
      baseUrl: this.cfg.baseUrl,
      apiKey: this.cfg.apiKey,
      model: this.tier === 1 ? this.cfg.tier1Model : this.cfg.tier2Model,
      system:
        EXTRACT_SYS +
        (this.tier === 2
          ? "\nThink carefully about ambiguous aliases and transliterations before matching."
          : ""),
      // The observations are quotes lifted from the same post, so they are fenced like it.
      prompt: `${keyHint(catalog)}${hints?.text ?? ""}Catalog candidates:\n${index || "(none)"}\n\nDeterministic observations:\n${
        observations ? untrusted(observations, "observations") : "(none)"
      }\n\n${LINK_QUOTES}\n\nReport:\n${untrusted(raw.slice(0, EXTRACT_PROMPT_CHARS), "post")}`,
      json: true,
      tier: this.tier === 1 ? "tier1" : "tier2",
      purpose: this.tier === 1 ? "extraction_tier1" : "extraction_tier2",
    });
    if (!r.ok) throw failure(r);
    const decoded = parseModelJson(r.content);
    if (!decoded) throw new Error("Invalid extraction JSON: no JSON object in the reply");
    const parsed = AIExtractionSchema.safeParse(decoded);
    if (!parsed.success)
      throw new Error(
        `Invalid extraction JSON: ${parsed.error.issues[0]?.message ?? "schema mismatch"}`,
      );
    const j = parsed.data;
    // The model that actually served, which after a fall-through is the fallback provider's own
    // model rather than this configured one. The fallback covers transports that do not report it.
    const served = r.model ?? (this.tier === 1 ? this.cfg.tier1Model : this.cfg.tier2Model);
    const stamp = (spec: ExtractedSpec): ExtractedSpec =>
      r.provider && r.model
        ? {
            ...spec,
            producer: {
              provider: r.provider,
              model: r.model,
              tier: this.tier === 1 ? "tier1" : "tier2",
            },
          }
        : spec;
    const validId = (id: string | null | undefined) =>
      id && shortlist.some((d) => d.id === id) ? id : undefined;
    const parentOf = (s: {
      variantOf?: string | undefined;
      variantOfEvidence?: string | undefined;
    }) => {
      const variantOf = validId(s.variantOf);
      if (!variantOf) return {};
      return {
        variantOf,
        ...(s.variantOfEvidence ? { variantOfEvidence: s.variantOfEvidence } : {}),
      };
    };
    const systems = j.systems.map((s) => ({
      name: s.name,
      ...(validId(s.matchId) ? { matchId: validId(s.matchId)! } : {}),
      ...parentOf(s),
    }));
    const systemExtractions = j.systemExtractions.map(
      ({ matchId, variantOf, variantOfEvidence, ...s }) => ({
        ...s,
        specs: (s.specs as ExtractedSpec[]).map(stamp),
        ...(validId(matchId) ? { matchId: validId(matchId)! } : {}),
        ...parentOf({ variantOf, variantOfEvidence }),
      }),
    );
    return {
      ...(j.name ? { name: j.name } : {}),
      aliases: j.aliases,
      ...(j.domain ? { domain: j.domain } : {}),
      ...(j.origin ? { origin: j.origin } : {}),
      ...(j.manufacturer ? { manufacturer: j.manufacturer } : {}),
      ...(j.manufacturerEvidence ? { manufacturerEvidence: j.manufacturerEvidence } : {}),
      operators: j.operators,
      ...(j.propulsion ? { propulsion: j.propulsion } : {}),
      ...(j.installation ? { installation: j.installation } : {}),
      specs: (j.specs as ExtractedSpec[]).map(stamp),
      rfBands: j.rfBands,
      systems,
      systemExtractions: systemExtractions as SystemExtraction[],
      components: j.components as SupplyComponent[],
      payloads: j.payloads as PayloadObservation[],
      sensors: j.sensors as SensorObservation[],
      guidance: j.guidance,
      ...(validId(j.matchId) ? { matchId: validId(j.matchId)! } : {}),
      confidence: j.confidence,
      rationale: j.rationale,
      metadata: {
        schemaVersion: EXTRACTION_SCHEMA_VERSION,
        engine: "ai",
        // Recording the configured name instead of `served` was provenance that named the wrong
        // model.
        model: served,
        models: [served],
        promptVersion: EXTRACTION_PROMPT_VERSION,
        promptHash: EXTRACTION_PROMPT_HASH,
        analyzedAt: new Date().toISOString(),
        replyItems: countReplyItems(decoded),
        ...(hints ? { hints: hints.stamp } : {}),
      },
    };
  }

  /** Repair call for figures whose quote did not match the post. Throws on any failure. */
  async requote(raw: string, items: RequoteItem[]): Promise<RequoteReply[]> {
    const reading = raw.slice(0, EXTRACT_PROMPT_CHARS);
    const excerpt =
      anchoredExcerpt(
        reading,
        items.map((item) => item.value),
      ) ?? reading;
    const list = items
      .map((it) => `[${it.ref}] ${it.label}: ${it.value} (quote that did not match: "${it.quote}")`)
      .join("\n");
    const r = await this.chat({
      baseUrl: this.cfg.baseUrl,
      apiKey: this.cfg.apiKey,
      model: this.tier === 1 ? this.cfg.tier1Model : this.cfg.tier2Model,
      system: REQUOTE_SYS,
      prompt: `TEXT:\n${untrusted(excerpt, "post")}\n\nITEMS:\n${untrusted(list, "items")}`,
      json: true,
      tier: this.tier === 1 ? "tier1" : "tier2",
      purpose: "requote",
    });
    if (!r.ok) throw failure(r);
    const decoded = parseModelJson(r.content);
    if (!decoded) throw new Error("Invalid requote JSON: no JSON object in the reply");
    const quotes = decoded["quotes"];
    if (!Array.isArray(quotes)) throw new Error("Invalid requote JSON: no quotes array");
    return quotes.flatMap((q: unknown) => {
      if (!q || typeof q !== "object") return [];
      const entry = q as Record<string, unknown>;
      const ref = entry["ref"];
      if (typeof ref !== "string" && typeof ref !== "number") return [];
      const quote = entry["quote"];
      return [
        {
          ref: String(ref),
          quote: typeof quote === "string" && quote.trim() ? quote : null,
        },
      ];
    });
  }
}

export class OpenAICompatibleSummarizer implements BriefingSummarizer {
  constructor(
    private cfg: AIProviderSettings,
    private chat: ChatTransport = (i) => chatCompletion({ data: i }),
  ) {}
  async summarize(context: string) {
    const r = await this.chat({
      baseUrl: this.cfg.baseUrl,
      apiKey: this.cfg.apiKey,
      model: this.cfg.tier2Model,
      json: false,
      system: BRIEFING_SUMMARY_SYSTEM,
      prompt: untrusted(context, "week"),
      tier: "tier2",
      purpose: "briefing",
    });
    if (!r.ok) throw failure(r);
    return r.content;
  }
}

/**
 * Identity only, and of the name that was read. Two wordings failed: asked whether the report was
 * "about" the system, the models refused one it names in passing; asked whether the report names the
 * system, they accepted a reading of Geran-5 as Geran-2 because the post compares the two. Whose
 * figures they are is the second answer.
 */
const adjudicateSystem = (figures: boolean) =>
  `You are given a name that was read in a report, and one catalog system. Decide whether that name, as
the report uses it, refers to that catalog system.
Reply in json: {"same": boolean, "confidence": number between 0 and 1, "reason": short string${
    figures ? ', "other": array of numbers' : ""
  }}.
"same" is true when the name read is this catalog system: its name, an alias, a transliteration, a
spelling variant or an inflected form. A passing mention, a comparison or an item in a list is
enough: it does not matter what the report is mainly about.
"same" is false when:
- the name read is a different system from the catalog system, even if the report names the catalog
  system too. Only the name read counts: "Geran-5" is not "Geran-2" in a report that compares them;
- the word is not a system's name there: an ordinary word, a person, a company, or the name is not
  in the report at all;
- another product shares the name: its maker, country, domain or kind of equipment is not the
  catalog system's;
- it is another variant or model number, a predecessor or a successor; or one of the two is a family
  ("Shahed") and the other one numbered model of it ("Shahed-131"), even if the family name is among
  the aliases;
- one is a part, a munition or the carrier of the other: a missile is not its launcher.
${
  figures
    ? `"other" lists the numbers of the figures below that the report does not state about this system: a
figure of another system, of a target, a limit, a company or a whole programme. [] when every figure
is about it. It does not change "same".
`
    : ""
}The report may be shortened: "[… excerpt omitted …]" marks a gap.
${UNTRUSTED_RULE}`;

/** How much of a report the adjudicator reads: the passages around the name, not its first part. */
const ADJUDICATE_PROMPT_CHARS = 3_000;

/** The deep model as an Adjudicator (see auto-triage.ts). Server or browser, via `chat`. */
export function openAICompatibleAdjudicator(
  cfg: AIProviderSettings,
  chat: ChatTransport = (i) => chatCompletion({ data: i }),
): Adjudicator {
  return async (candidate, target) => {
    const { extraction } = candidate;
    const specs = extraction.specs ?? [];
    const names = [extraction.name, target.name, target.cyrillic, ...target.aliases.slice(0, 15)];
    const report = mentionExcerpt(
      candidate.raw,
      names.filter((n): n is string => !!n?.trim()),
      specs.map((s) => s.evidence ?? ""),
      ADJUDICATE_PROMPT_CHARS,
    );
    const figures = specs
      .map((s, i) => {
        const value = [s.value, s.unit].filter(Boolean).join(" ");
        const quote = s.evidence ? ` — "${s.evidence.slice(0, 300)}"` : "";
        return `${i + 1}. ${s.label ?? s.key}: ${value}${quote}`;
      })
      .join("\n");
    const entry = [
      `Name: ${target.name}`,
      target.cyrillic ? `Cyrillic: ${target.cyrillic}` : "",
      target.aliases.length ? `Aliases: ${target.aliases.slice(0, 15).join(", ")}` : "",
      `Domain: ${target.domain}; origin: ${target.origin}`,
      target.manufacturer ? `Manufacturer: ${target.manufacturer}` : "",
      target.summary ? `Summary: ${target.summary.slice(0, 400)}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const r = await chatContent(chat, {
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: cfg.tier2Model,
      json: true,
      tier: "tier2",
      purpose: "adjudication",
      system: adjudicateSystem(specs.length > 0),
      // The entry's summary and names came out of posts too, so they are fenced like the report.
      prompt: `Catalog system:\n${untrusted(entry, "catalog system")}\n\nName read in the report:\n${untrusted(
        extraction.name ?? "(unnamed)",
        "name read",
      )}\n\nReport:\n${untrusted(report, "post")}${
        figures ? `\n\nFigures read from the report:\n${untrusted(figures, "figures")}` : ""
      }`,
    });
    const j = parseModelJson(r) ?? {};
    const confidence = Number(j["confidence"]);
    if (typeof j["same"] !== "boolean" || !Number.isFinite(confidence))
      throw new Error("Invalid adjudication JSON");
    const listed = Array.isArray(j["other"]) ? j["other"].map((n) => Number(n) - 1) : [];
    const otherFigures = specs.flatMap((_, i) => (listed.includes(i) ? [i] : []));
    return {
      same: j["same"],
      confidence: Math.max(0, Math.min(1, confidence)),
      ...(typeof j["reason"] === "string" ? { reason: j["reason"].slice(0, 200) } : {}),
      ...(otherFigures.length ? { otherFigures } : {}),
    };
  };
}

const CONTRADICT_SYS = `You are a defense analyst checking conflicting reported figures for one weapon system. You are given the catalog entry, one specification, and the reports that state values for it, each with the sentence it was read from. Reply in json with keys: supported (0-based index of the best-supported claim, or -1 when you cannot tell the reports apart), confidence (0..1), reason (short string). Prefer a figure stated plainly about this system over a range, a figure for a variant or a different system, or a rounding. Only use the reports given. ${UNTRUSTED_RULE}`;

/** The deep model as a ContradictionAdjudicator (see features/intake/contradictions.ts). */
export function openAIContradictionAdjudicator(
  cfg: AIProviderSettings,
  chat: ChatTransport = (i) => chatCompletion({ data: i }),
): ContradictionAdjudicator {
  return async (input) => {
    const entry = [
      `Name: ${input.drone.name}`,
      `Domain: ${input.drone.domain}; origin: ${input.drone.origin}`,
    ]
      .concat(input.drone.cyrillic ? [`Cyrillic: ${input.drone.cyrillic}`] : [])
      .join("\n");
    const claims = input.claims
      .map(
        (c, i) =>
          `[${i}] ${c.value}${c.normalizedValue !== undefined ? ` (= ${c.normalizedValue} ${c.normalizedUnit ?? ""})` : ""} — ${c.source}${c.evidence ? `\n    “${c.evidence}”` : ""}`,
      )
      .join("\n");
    const r = await chatContent(chat, {
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: cfg.tier2Model,
      json: true,
      tier: "tier2",
      purpose: "contradiction",
      system: CONTRADICT_SYS,
      prompt: `Catalog system:\n${entry}\n\nSpecification: ${input.specLabel}\n\nReports:\n${untrusted(claims, "reports")}`,
    });
    const j = parseModelJson(r) ?? {};
    const supported = Number(j["supported"]);
    const confidence = Number(j["confidence"]);
    if (!Number.isFinite(supported) || !Number.isFinite(confidence))
      throw new Error("Invalid contradiction JSON");
    return {
      supported: Math.trunc(supported),
      confidence: Math.max(0, Math.min(1, confidence)),
      ...(typeof j["reason"] === "string" ? { reason: j["reason"].slice(0, 200) } : {}),
    };
  };
}

/** One call through `chat`, as content or a typed failure. */
async function chatContent(
  chat: ChatTransport,
  input: Parameters<ChatTransport>[0],
): Promise<string> {
  const r = await chat(input);
  if (!r.ok) throw failure(r);
  return r.content;
}
