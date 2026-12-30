import { describe, expect, it } from "vitest";
import { extractArticleText } from "@/shared/infra/article.server";
import {
  articleParagraphs,
  filterGeneralContent,
  filterTelegramContent,
} from "@/shared/infra/sources/content-filters";

const LONG = "The maker showed the drone at the fair and answered questions about it. ".repeat(7);
const page = (body: string) =>
  `<html><head><title>T</title></head><body><article><h1>The Moth is shown</h1>${body}</article></body></html>`;
const text = (body: string) => extractArticleText(page(body), "https://example.com/moth");

describe("what is taken out of a collected text", () => {
  // Each lost everything between its two words until 2026-12-30.
  it.each([
    "The Moth has a range of about 2,000 km, Russian officials said.",
    "It carries 30 kg.\nThe minister had no comments on the 400 km range.",
    "Built by Kvertus, it weighs 12 kg.\nA short bio of the designer follows.",
    "In previous tests it flew 90 km. The next version will fly farther.",
    "Under the terms of the deal, 40 units enter service in 2027.",
    "They share the 15 kg warhead. A Twitter post showed it.",
  ])("leaves a sentence whole: %s", (s) => {
    expect(filterGeneralContent(s)).toBe(s);
    expect(filterTelegramContent(s)).toBe(s);
  });

  it("drops lines that are only the page's own", () => {
    const lines = ["Advertisement", "12 comments", "Follow us on Telegram", "It flies 40 km."];
    expect(filterGeneralContent(lines.join("\n"))).toBe("It flies 40 km.");
  });

  it("takes only the marks out of a Telegram post", () => {
    expect(filterTelegramContent("**Moth**\n14:30 it flew 90 km\nend")).toBe(
      "Moth\n14:30 it flew 90 km\nend",
    );
  });

  it("ends the article where the list of other stories starts, once there is an article", () => {
    expect(articleParagraphs(["Latest news", LONG, "Latest News", "A tank was shown."])).toEqual([
      "Latest news",
      LONG,
    ]);
  });

  it("goes on after a box inside the article", () => {
    for (const box of ["Other Topics of Interest", "Згадки в матеріалі", "Читайте також:"])
      expect(articleParagraphs([LONG, box, "It flies 40 km."])).toEqual([LONG, "It flies 40 km."]);
  });
});

describe("what is read of an article", () => {
  it("reads lists and tables as specification rows, in the order they stand", async () => {
    const t = await text(
      `<p>${LONG}</p><h2>Specifications</h2><ul><li>Range: 150 km</li><li>Weight 12 kg</li></ul>` +
        `<table><tr><td>Endurance</td><td>3 hours</td></tr><tr><th></th><th>A</th><th>B</th></tr>` +
        `<tr><td>Speed</td><td>90 km/h</td><td>120 km/h</td></tr></table><p>${LONG}</p>`,
    );
    const at = [
      "Specifications",
      "- Range: 150 km",
      "- Weight 12 kg",
      "- Endurance: 3 hours",
      "| Speed | 90 km/h | 120 km/h |",
    ].map((s) => t?.indexOf(s));
    expect(at.every((i) => i! > 0)).toBe(true);
    expect([...at].sort((a, b) => a! - b!)).toEqual(at);
  });

  it("keeps an empty cell, and the columns of a wide row apart", async () => {
    const t = await text(
      `<p>${LONG}</p><table><tr><td></td><td>Shahed-136</td><td>XQ-9</td></tr>` +
        `<tr><td>Range</td><td></td><td>900 km</td></tr></table><p>${LONG}</p>`,
    );
    expect(t).toContain("| – | Shahed-136 | XQ-9 |");
    expect(t).toContain("| Range | – | 900 km |");
  });

  it("reads the paragraphs of a table that only places the article on the page", async () => {
    const t = await text(
      `<table><tr><td><p>${LONG}</p><p>It flies 40 km.</p><p>It weighs 5 kg.</p></td><td>Side note</td></tr></table>`,
    );
    expect(t?.split("\n\n")).toEqual(
      expect.arrayContaining(["It flies 40 km.", "It weighs 5 kg."]),
    );
  });

  it("puts a space where the page breaks a line", async () => {
    const t = await text(
      `<p>${LONG}</p><p>${LONG}</p><ul><li><div>Range</div><div>150 km</div></li><li>Weight<br>5 kg</li></ul>`,
    );
    expect(t).toContain("- Range 150 km");
    expect(t).toContain("- Weight 5 kg");
  });

  it("keeps a feed line that calls to the reader and then states a figure", () => {
    expect(
      filterGeneralContent("Join us at IDEX to see the drone with a range of 40 km."),
    ).toContain("40 km");
    expect(filterGeneralContent("Join us on Telegram")).toBe("");
  });

  it("states a list inside a list, and a paragraph inside an item, once", async () => {
    const t = await text(
      `<p>${LONG}</p><p>${LONG}</p><ul><li><p>Payload 5 kg</p></li><li>Fits<ul><li>Warhead 3 kg</li></ul></li></ul>`,
    );
    expect(t?.match(/Payload 5 kg/g)).toHaveLength(1);
    expect(t?.match(/Warhead 3 kg/g)).toHaveLength(1);
  });

  it("leaves out a block that is only a link to another story", async () => {
    const t = await text(
      `<p>${LONG}</p><h3><a href="/x">Another drone flies 900 km in a test over the sea</a></h3><p>${LONG}</p>`,
    );
    expect(t).not.toContain("900 km");
  });
});
