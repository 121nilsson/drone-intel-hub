import { aliasStem } from "./alias-policy";
import { phoneticText } from "./name-key";

/**
 * What a system's name says about where it sits in its family: the base it is named after, the
 * numbered model, and the modification letters or block after it ("Lancet-3M" is base Lancet,
 * model 3, modification M; "LOCUST X3" is base LOCUST, model X3; "Patriot PAC-3 MSE" carries a
 * modification MSE). Pure, folded across scripts and spellings by phoneticText, so "Ланцет-3М" and
 * "Lancet-3M" read the same.
 *
 * The parse is never evidence and never a source. It says which pairs are worth asking the reports
 * about (relation candidates) and which names cannot be one system on a name match alone (the merge
 * gate): a bare base and a numbered model of it are a family and its member, and X-3 and X-3M can
 * be different systems.
 */
export interface Designation {
  /** The folded words the system is named after, descriptors left out ("lokust", "lanset"). */
  base: string;
  /** The folded numbered designation: letters before the number, the number, letters after. */
  model?: string;
  /** The number in the model ("3" in X3, "136" in Shahed-136). */
  number?: string;
  /** Letters after the number in the same token ("m" in 3M). */
  suffix?: string;
  /** Block or mark ("2" for Block II, Mk 2). */
  block?: string;
  /** Words after the model that set a modification apart ("mse", "pro"). */
  modification?: string;
}

/**
 * Words that describe what a system is and never which one: dropped wherever they stand, so "LOCUST®
 * Laser Weapon System" and "Лазерна система LOCUST X3" read as base LOCUST. Kept to words no
 * system is named by; aliasStem drops the trailing class words first.
 */
const DESCRIPTORS = new Set(
  (
    "laser lasers weapon weapons directed energy high power modular counter anti " +
    "system systems complex platform drone drones uav uas missile missiles munition " +
    "munitions loitering interceptor interceptors " +
    "лазерна лазерний лазерный лазерная система системи системы комплекс бпла дрон дрони ракета"
  ).split(" "),
);

const ROMAN: Record<string, string> = { i: "1", ii: "2", iii: "3", iv: "4", v: "5", vi: "6" };

/** Mark and block words, folded: "Block II", "Mk 2", "Mod 1". */
const BLOCK_WORDS = new Set(["blok", "mk", "mark", "mod"]);

const hasDigit = (t: string) => /\d/.test(t);

export function parseDesignation(name: string): Designation {
  // A parenthesised part is another name for the same thing ("Geran-2 (Shahed-136)"), not a part
  // of this one; the trademark signs are typography.
  const plain = name.replace(/\([^)]*\)/g, " ").replace(/[®™©]/g, "");
  const stem = aliasStem(plain) || plain;
  // Words are read before they are folded: folding merges doubled letters, and "II" must still
  // read as two.
  const tokens = stem
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t && !DESCRIPTORS.has(t))
    // A Roman numeral after a block word is its number ("Block II" is block 2).
    .map((t, i, all) => (i > 0 && BLOCK_WORDS.has(phoneticText(all[i - 1]!)) ? (ROMAN[t] ?? t) : t))
    .map((t) => phoneticText(t).replace(/ /g, ""))
    .filter(Boolean);
  const at = tokens.findIndex(hasDigit);
  if (at === -1) return { base: tokens.join(" ") };
  // "Block II" and "Mk 2" are read before the model: a block word is not a base word.
  const baseTokens = tokens.slice(0, at).filter((t) => !BLOCK_WORDS.has(t));
  const out: Designation = { base: baseTokens.join(" ") };
  const token = tokens[at]!;
  const m = /^([a-z]*)(\d+)([a-z]*)$/.exec(token);
  const prev = tokens[at - 1];
  if (prev && BLOCK_WORDS.has(prev)) {
    out.block = m?.[2] ?? token;
  } else {
    out.model = token;
    if (m) {
      out.number = m[2]!;
      if (m[3]) out.suffix = m[3];
    }
  }
  const rest: string[] = [];
  for (let i = at + 1; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (BLOCK_WORDS.has(t) && tokens[i + 1]) {
      out.block = tokens[i + 1]!;
      i++;
      continue;
    }
    // A second number is another designation in the same name: the first one is this system's.
    if (hasDigit(t)) break;
    rest.push(t);
  }
  if (rest.length) out.modification = rest.join(" ");
  return out;
}

/**
 * How two names stand to each other by their designations:
 * - `same`: the same base and the same designation;
 * - `base_and_model`: one is the bare base, the other a numbered model of it (LOCUST, LOCUST X3);
 * - `different_model`: the same base and different numbered models (Shahed-136, Shahed-238);
 * - `different_modification`: the same model, a different suffix, block or modification (Lancet-3,
 *   Lancet-3M);
 * - `unrelated`: different bases, or a name with no base to compare.
 */
export type DesignationRelation =
  "same" | "base_and_model" | "different_model" | "different_modification" | "unrelated";

const modelKey = (d: Designation) => (d.model ?? "").replace(/[a-z]+$/, "");

export function designationRelation(a: string, b: string): DesignationRelation {
  const [x, y] = [parseDesignation(a), parseDesignation(b)];
  if (!x.base || x.base !== y.base) return "unrelated";
  const [xm, ym] = [!!(x.model || x.block), !!(y.model || y.block)];
  if (!xm && !ym) return "same";
  if (xm !== ym) return "base_and_model";
  if (modelKey(x) !== modelKey(y)) return "different_model";
  if (
    (x.suffix ?? "") !== (y.suffix ?? "") ||
    (x.block ?? "") !== (y.block ?? "") ||
    (x.modification ?? "") !== (y.modification ?? "")
  )
    return "different_modification";
  return "same";
}

/** Whether `name` is the plain designation `base` with something added: F-35A of F-35. */
export function isModificationOf(name: string, base: string): boolean {
  const b = parseDesignation(base);
  return (
    !b.suffix &&
    !b.block &&
    !b.modification &&
    designationRelation(name, base) === "different_modification"
  );
}

/**
 * The strongest designation difference between two lists of names, each list one entry's own
 * names: `same` as soon as any pair is the same system by its designation, since one shared name
 * settles it; otherwise the first difference found.
 */
export function designationsApart(
  namesA: readonly string[],
  namesB: readonly string[],
): Exclude<DesignationRelation, "same" | "unrelated"> | undefined {
  let found: Exclude<DesignationRelation, "same" | "unrelated"> | undefined;
  for (const a of namesA)
    for (const b of namesB) {
      const r = designationRelation(a, b);
      if (r === "same") return undefined;
      if (r !== "unrelated") found ??= r;
    }
  return found;
}

/** True when `child` is named as a numbered model of `parent`'s bare base: a relation candidate. */
export function namedAsModelOf(child: string, parent: string): boolean {
  const [c, p] = [parseDesignation(child), parseDesignation(parent)];
  return !!c.base && c.base === p.base && !!(c.model || c.block) && !p.model && !p.block;
}
