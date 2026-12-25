import type { SupplyComponent } from "./types";

/** What the engine rule calls every part it finds (heuristics/extractors/observations.ts). */
export const ENGINE_RULE_PART = "Engine / motor";

/** Lower-case, trimmed, punctuation and runs of space collapsed to one space. */
export function foldSupplyName(s: string | undefined): string {
  return (s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Words that say a part is an engine and not which one, folded. */
const ENGINE_WORDS =
  /(?<!\p{L})(?:engines?|motors?|turbojet|turbofan|turboprop|turboshaft|jet|piston|rotary|(?:two|four) stroke|двигун\p{L}*|двигател\p{L}*|мотор(?:а|ом|и)?|турбореактивн\p{L}*)(?!\p{L})/gu;
/** A designation and nothing else: "r500", "dle60", "md 550", "fj44 4m". */
const ONLY_DESIGNATION = /^\p{L}{1,8} ?\d{1,4}\p{L}{0,3}(?: \d\p{L}{0,2})?$/u;

/**
 * What makes two readings one part, for the stored entry and the supply-chain page alike: part and
 * model together, so a different model of the same part is a different row. An engine is the
 * exception, since reports and the engine rule put its designation in either field: "Engine / motor,
 * R500", "Turbojet engine R500" and "R500" are one row. "R500UR" and "MD-550 clone" are not: only
 * words that say it is an engine are set aside, and nothing is joined for looking alike. Two named
 * makers of one part are two rows (`sameMaker` in named-part.ts).
 */
export function componentKey(c: { part: string; model?: string | undefined }): string {
  const part = foldSupplyName(c.part);
  const model = foldSupplyName(c.model);
  const rest = part.replace(ENGINE_WORDS, " ").replace(/ +/g, " ").trim();
  // "R-500" folds to "r 500", which is "R500" written with a hyphen.
  const whole = (s: string) => (ONLY_DESIGNATION.test(s) ? s.replace(/ /g, "") : s);
  if (!model) return ONLY_DESIGNATION.test(rest) ? whole(rest) : part;
  return !rest && /\p{L}/u.test(model) ? whole(model) : `${part} | ${model}`;
}

const norm = (s: string) => s.trim().toLowerCase();

/** The key before 2026-12-25, which merges recorded then still name their parts by. */
export const formerComponentKey = (
  c: Pick<SupplyComponent, "part" | "manufacturer" | "model">,
): string => `${norm(c.part)}|${norm(c.manufacturer)}|${norm(c.model ?? "")}`;
