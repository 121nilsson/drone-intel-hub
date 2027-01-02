import type { Drone, Extraction } from "@/entities/drone/types";
import type { IntelExtractor } from "@/shared/contracts/ai";
import {
  compileRuleSnapshot,
  type DynamicRuleRow,
  type RuleSnapshot,
} from "@/shared/contracts/rules";
import { HeuristicExtractor } from "@/shared/infra/heuristic-ai";

/** A stopword list that keeps what it was asked about. */
class AskedWords extends Set<string> {
  readonly asked = new Set<string>();
  override has(word: string) {
    this.asked.add(word);
    return super.has(word);
  }
}

/**
 * The active rules' reading of each text, made once and shared by every shadow rule compared with it.
 *
 * It also knows which rules cannot change a text. The extractor uses the rules' stopwords only by asking
 * the list about one word at a time, so with and without a shadow stopword it takes the same steps until
 * it asks about that word. A rule whose word was never asked about needs no reading of its own.
 *
 * For one catalogue and one set of active rules. After an activation a new one is needed.
 */
export class BaselineReader implements IntelExtractor {
  readonly label = "Active rules";
  readonly tier = 1;
  private readonly rules: RuleSnapshot;
  private readonly extractor = new HeuristicExtractor(1);
  private readonly readings = new Map<string, { extraction: Extraction; asked: Set<string> }>();

  constructor(
    active: DynamicRuleRow[],
    private readonly catalog: Drone[],
  ) {
    this.rules = compileRuleSnapshot(active);
  }

  async extract(raw: string): Promise<Extraction> {
    const known = this.readings.get(raw);
    if (known) return known.extraction;
    const stopwords = new AskedWords(this.rules.stopwords);
    const extraction = await this.extractor.extract(raw, this.catalog, undefined, {
      rules: { ...this.rules, stopwords },
    });
    this.readings.set(raw, { extraction, asked: stopwords.asked });
    return extraction;
  }

  /** Whether `rule` beside the active ones may read `raw` another way. True for a text not read yet. */
  mayDiffer(raw: string, rule: RuleSnapshot): boolean {
    const known = this.readings.get(raw);
    if (!known) return true;
    // Aliases, cues, filters and scales have no such record: those rules always get a reading.
    if (rule.aliases.size || rule.cues.length || rule.filters.length || rule.scales.length)
      return true;
    return [...rule.stopwords].some((w) => known.asked.has(w));
  }
}
