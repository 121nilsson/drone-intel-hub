import { usableOrganisationName } from "@/entities/drone/organisation-country";
import { isNamedMaker } from "@/entities/drone/named-part";
import { spellingGroups } from "@/entities/drone/spelling-groups";
import { organizationKey } from "@/entities/drone/types";
import { buyerKey } from "@/entities/procurement/buyer-key";
import { isUnknown } from "@/entities/procurement/same-deal";
import { groups } from "./groups";

/** " & " joins two companies in one string, or stands inside one company's name. */
const AMPERSAND = /\s+&\s+/;

/** "Airbus Defence and Space": the second half is a field of work, so it is one company's name. */
const AND_FIELD =
  /\s+(?:and|&)\s+(?=(?:space|technology|industry|aerospace|tactical|procurement|logistics|rocket|defen[cs]e|engineering)(?!\p{L}))/giu;

/** "Iran", "Ukrainian": where something is from, and nobody in particular. The UN is somebody. */
const onlyCountry = (name: string) => /^(?!UN:)[A-Z]{2}(?:_[A-Z]{2})*:$/.test(buyerKey(name));

/**
 * A description where a name should be: "An international customer", "European country", "Defense
 * ministry of a European NATO country". 8 of the 48 buyers read by hand on 2026-12-29 were one, and
 * each would have joined deals of different buyers.
 */
const DESCRIBED =
  /^an?\s|^not\s|^(?:неизвест|невідом)|\bof an?\s|\b(?:undisclosed|unnamed|unspecified)\b|(?<!\p{L})(?:countr(?:y|ies)|(?<!united )nations?|member(?:\s+states?)?|customers?|companies|agencies|donors|buyers|universities|organi[sz]ations)$|^Російські\s/iu;

/** Two organisations in one string: "A; B", "A in cooperation with B", "A в кооперации с B". */
const JOINED =
  /;|\b(?:in (?:collaboration|cooperation|partnership) with|alongside|joint venture of)\b|\s(?:и|і|та)\s|в кооперации с|у взаємодії з/iu;

/** "Ukrainian company": a country and the word for any firm. */
const ANY_FIRM = /\s+(?:company|manufacturer|firm|contractor|government)$/i;

/** A name without what stands in brackets after it, or between two names. */
export const organisationName = (name: string): string =>
  name
    .replace(/\s*\([^()]*\)/g, "")
    .replace(/\s*\(.*$/, "")
    .trim();

/** "GD-OTS" for "General Dynamics Ordnance and Tactical Systems": its letters, in its order. */
function abbreviates(short: string, long: string): boolean {
  const letters = short.replace(/[^\p{L}]/gu, "");
  if (letters.length < 3 || letters !== letters.toUpperCase()) return false;
  const name = long.toUpperCase();
  let at = -1;
  for (const [i, l] of [...letters].entries()) {
    at = name.indexOf(l, at + 1);
    if (at < 0 || (i === 0 && at !== 0)) return false;
  }
  return true;
}

/**
 * What a quote may call an organisation: its name, and a bracket only where that is the name in
 * short or in full. "(US)" and "(propulsion)" after a company are words any quote may hold.
 */
export function organisationNames(name: string): string[] {
  const own = organisationName(name);
  const inside = /\(([^()]+)\)/.exec(name)?.[1]?.trim();
  return inside && (abbreviates(inside, own) || abbreviates(own, inside)) ? [own, inside] : [own];
}

/** What kind of company it is, in the scripts the posts are written in. */
const LEGAL_FORM =
  /(?<![\p{L}\p{N}])(?:p?jsc|[oc]jsc|llc|ltd|limited|inc|incorporated|corp|corporation|co|company|gmbh|plc|о?ао|пао|ооо|зао|тов|ат|прат|пат)(?![\p{L}\p{N}])\.?/giu;

/** A name without "Inc." and the like. "Company" alone is all there is to that name. */
export function withoutLegalForm(name: string): string {
  const plain = organisationName(name).replace(LEGAL_FORM, " ").trim();
  return /[\p{L}\p{N}]/u.test(plain) ? plain : organisationName(name);
}

/**
 * What two spellings of one organisation have in common: the words of "U.S. Army" and "US Army", or
 * the letters of "Fire Point" and "FirePoint", the latter also without a legal form. 28
 * organisations were two or three nodes for that on 2026-12-29, each with some of the systems.
 */
function spellings(name: string): string[] {
  // The words are read with the legal form still there: without it "Kingdom Co" has none left.
  const words = buyerKey(organisationName(name));
  const letters = withoutLegalForm(name)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
  return [...(words ? [words] : []), `letters:${letters}`];
}

/** A name as it is said: without "ООО", its quotation marks, and "завод" before a quoted name. */
const spoken = (name: string): string =>
  withoutLegalForm(name)
    .replace(/^завод\s+(?=[«"“„])/iu, "")
    .replace(/[«»"“”„]/g, "")
    .trim();

/** "GA-ASI" of "General Atomics (GA-ASI)": what an organisation is called in short. */
const shortIn = (raw: string): string | undefined =>
  /^[^()]+\(([A-Z][A-Z&-]{2,}[A-Z])\)$/.exec(raw.trim())?.[1];

/**
 * A company and its longer name written with one and the same short form: "General Atomics (GA-ASI)"
 * and "General Atomics Aeronautical Systems, Inc. (GA-ASI)" were two makers of one Reaper. The one
 * name must begin the other and the bracket be the longer one in short: a holding in the bracket
 * ("Almaz (ROSTEC)", "Almaz Antey (ROSTEC)") joins nobody.
 */
function sharedShortForms(names: readonly string[]): [string, string][] {
  const words = (n: string) =>
    withoutLegalForm(n)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  const by = new Map<string, string[]>();
  for (const n of names) {
    const short = shortIn(n);
    if (short) by.set(short, [...(by.get(short) ?? []), n]);
  }
  return [...by.values()].flatMap((same) =>
    same.flatMap((a) =>
      same.flatMap((b): [string, string][] =>
        words(b).startsWith(`${words(a)} `) && abbreviates(shortIn(b)!, words(b)) ? [[a, b]] : [],
      ),
    ),
  );
}

export interface OrganisationReader {
  /** The key of the organisation a name stands for; "" when it stands for none. */
  (name: string | undefined): string;
  /** Keys that other spellings of an organisation would have had, to the one it has. */
  moved: ReadonlyMap<string, string>;
}

/**
 * Which organisation a name is, or none. Not knowing the maker must never look like sharing one, so
 * "Unknown", several companies in one string and a bare country are nobody. "Pratt & Whitney" is one
 * company unless both halves are known by themselves, and "U.S. Army" and "US Army" are one, as
 * `spellings` folds them, and so is one name in two alphabets. They take every name the catalogue holds: `all` is read before any
 * answer, so neither the order of the entries nor the role a name is met in decides anything.
 */
export function organisationReader(all: Iterable<string>): OrganisationReader {
  const names = [...new Set(all)];
  const known = new Set(names.filter((n) => !AMPERSAND.test(n)).map(organizationKey));
  const read = (raw: string): string => {
    if (isUnknown(raw) || !isNamedMaker(raw)) return "";
    // Brackets go first: "Airbus (airframe), Kratos (XQ-58A)" is two companies, not Airbus.
    const name = organisationName(raw);
    if (!name || DESCRIBED.test(name) || JOINED.test(name)) return "";
    const halves = name.split(AMPERSAND);
    const two = halves.length > 1 && halves.every((h) => known.has(organizationKey(h)));
    if (two || !usableOrganisationName(name.replace(AND_FIELD, "&").replace(AMPERSAND, "&")))
      return "";
    if (onlyCountry(name) || onlyCountry(name.replace(ANY_FIRM, ""))) return "";
    const key = organizationKey(name);
    return key === "unknown" ? "" : key;
  };

  const { root, join, joined } = groups();
  const spelled = new Map<string, string>();
  for (const n of names) {
    const key = read(n);
    if (!key) continue;
    for (const s of spellings(n)) {
      join(key, spelled.get(s) ?? key);
      spelled.set(s, key);
    }
  }
  // One name in two alphabets: "Atlant Aero", «Атлант Аэро» and Атлант-Аеро were three of four
  // makers of the Molniya family, and one on the Supply chain page.
  const heard = names.flatMap((n) => {
    const key = read(n);
    return key ? [{ key, label: spoken(n), systems: new Set<string>() }] : [];
  });
  for (const [from, to] of spellingGroups(heard)) join(from, to);
  for (const [a, b] of sharedShortForms(names)) if (read(a) && read(b)) join(read(a), read(b));
  const moved = new Map(joined().map((key) => [key, root(key)]));

  // One maker is asked about once per system it builds.
  const answers = new Map<string, string>();
  const reader = (raw = "") => {
    let key = answers.get(raw);
    if (key === undefined) {
      const own = read(raw);
      answers.set(raw, (key = moved.get(own) ?? own));
    }
    return key;
  };
  return Object.assign(reader, { moved });
}
