import { describe, expect, it } from "vitest";
import { addsNothingTo } from "@/entities/dispatch/copy";
import { isNearDuplicate, simHash64 } from "@/entities/dispatch/simhash";
import type { RawDispatch } from "@/entities/dispatch/types";
import { LocalDispatchRepository } from "@/shared/infra/storage/local-repository";
import corpus from "./fixtures/eval-corpus.json";

const MONDAY =
  "Overnight the enemy attacked with 176 strike drones from the Oryol, Kursk and Millerovo directions. As of 08:00 air defence has shot down 140 drones in the north, south and east of the country, and 36 hits were recorded at 14 locations.";
const TUESDAY = MONDAY.replace("176", "203").replace("140", "187").replace("36 hits", "16 hits");

const ARTICLE =
  "The maker showed the Zephyr-9 to reporters on Thursday and said that it flies for eleven hours on one tank. " +
  "Its airframe is built of carbon fibre by a small team outside the capital, and the first customer is the coast guard. " +
  "A second version with a longer wing is planned for the spring, when the factory moves to a larger hall by the river.";
const TEASER = ARTICLE.slice(0, ARTICLE.indexOf(" Its airframe"));

const stored = (id: string, text: string, fingerprint = simHash64(text)): RawDispatch => ({
  id,
  sourceId: "s",
  sourceName: "Source",
  externalId: id,
  url: `https://example.com/${id}`,
  text,
  contentHash: fingerprint,
  createdAt: "2027-01-01T00:00:00Z",
  status: "pending",
});

describe("what makes a post a copy", () => {
  it("is not the day before's report with other numbers, near as its fingerprint is", () => {
    expect(addsNothingTo(TUESDAY, MONDAY)).toBe(false);
    expect(addsNothingTo(MONDAY, MONDAY)).toBe(true);
  });

  it("is not one channel's template around another report", () => {
    const frame = (body: string) =>
      `Subscribe to our channel for the latest news. ${body} Send us your videos and photographs, we read every message.`;
    const a = frame(
      "A drone boat was found on the beach near Odesa by two fishermen this morning.",
    );
    const b = frame("The parliament has voted to buy forty radars for the northern border units.");
    expect(addsNothingTo(b, a)).toBe(false);
  });

  it("is a teaser of a stored article, and not the article behind a stored teaser", () => {
    expect(addsNothingTo(TEASER, ARTICLE)).toBe(true);
    expect(addsNothingTo(ARTICLE, TEASER)).toBe(false);
  });

  it("is not the same sentence about another system", () => {
    expect(addsNothingTo(ARTICLE.replace("Zephyr", "Kestrel"), ARTICLE)).toBe(false);
  });

  it("is the same text in Turkish", () => {
    const text = "İHA üreticisi yeni modelini İstanbul fuarında tanıttı ve ilk teslimatı açıkladı.";
    expect(addsNothingTo(text, text)).toBe(true);
  });

  it("is a reprint with a credit line", () => {
    expect(addsNothingTo(`${ARTICLE}\n\nvia @channel`, ARTICLE)).toBe(true);
  });

  it("finds no two posts of the evaluation corpus to be one", () => {
    const texts = (corpus as unknown as { fixtures?: { text: string }[] }).fixtures ?? corpus;
    const all = (texts as { text: string }[]).map((f) => f.text);
    expect(all.length).toBeGreaterThan(10);
    const pairs = all.flatMap((a, i) => all.slice(0, i).map((b) => [a, b] as const));
    expect(pairs.filter(([a, b]) => a !== b && addsNothingTo(a, b))).toEqual([]);
  });
});

describe("the repository's search for a copy", () => {
  it("passes by a near fingerprint that is another story and goes on to the true one", () => {
    const fp = simHash64(ARTICLE);
    const repo = new LocalDispatchRepository();
    repo.add(stored("true", ARTICLE));
    // Newer, so it is asked first, and one bit from the article's own fingerprint.
    const near = (BigInt(`0x${fp}`) ^ 1n).toString(16).padStart(16, "0");
    expect(isNearDuplicate(fp, near)).toBe(true);
    repo.add(stored("other", MONDAY, near));
    expect(repo.duplicateOf(fp, ARTICLE)).toBe("true");
  });

  it("does not take the same fingerprint for the same text", () => {
    const repo = new LocalDispatchRepository();
    const fp = simHash64(ARTICLE);
    repo.add(stored("other", MONDAY, fp));
    expect(repo.duplicateOf(fp, ARTICLE)).toBeNull();
  });
});
