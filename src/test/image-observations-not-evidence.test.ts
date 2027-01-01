import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Decision 7 and 14 of the image plan: what a model says an image shows (`ImageReading.kind`,
 * `.resembles`, the text it read) is shown as unconfirmed and read by no gate, no consensus rule
 * and no identity loop. This reads the source of every one of them and fails when one reaches for
 * a reading. It is a text check on purpose: a loop that imported a reading would pass every type
 * check, and the failure it causes (a picture standing in for a witness) is silent.
 */

const ROOT = process.cwd();
const list = (dir: string, keep: (name: string) => boolean) =>
  readdirSync(join(ROOT, dir))
    .filter((n) => n.endsWith(".ts") && keep(n))
    .map((n) => `${dir}/${n}`);

const DRONE = "src/entities/drone";
const files = [
  ...list("src/shared/infra/identity", () => true),
  ...list(
    DRONE,
    (n) =>
      /(-gate|-support)\.ts$/.test(n) ||
      /^(duplicate|identity-|merge-|relation|alias-|split-|reader-vote|claim-review)/.test(n) ||
      ["family-class.ts", "origin-audit.ts", "catalog-invariants.ts"].includes(n),
  ),
];

const FORBIDDEN: [string, RegExp][] = [
  ["imports the image-reading entity", /entities\/media\/image-reading/],
  ["imports the image-reading loop", /media\/image-reading\.server/],
  ["imports the image second reader", /image-review\.server/],
  ["reads an asset's reading", /\.reading\b/],
  ["names a resemblance", /\bresembles\b/],
  ["reads the text a model read in an image", /\bimageText\b/],
  ["reads what the kind check made of a picture", /\bkindCheck\b|media\/kind-check/],
];

describe("image observations are not evidence", () => {
  it("finds the identity loops, the gates and the consensus code it is meant to guard", () => {
    for (const must of [
      "src/shared/infra/identity/alias-promotion.server.ts",
      "src/shared/infra/identity/merge-promotion.server.ts",
      "src/shared/infra/identity/duplicate-jury.server.ts",
      `${DRONE}/merge-gate.ts`,
      `${DRONE}/alias-support.ts`,
      `${DRONE}/split-gate.ts`,
      `${DRONE}/family-class.ts`,
      `${DRONE}/origin-audit.ts`,
      `${DRONE}/catalog-invariants.ts`,
      `${DRONE}/claim-review.ts`,
      `${DRONE}/reader-vote.ts`,
    ])
      expect(files, must).toContain(must);
  });

  it("the patterns catch each way a loop could reach a reading", () => {
    const samples = [
      'import { x } from "@/entities/media/image-reading";',
      'import { y } from "@/shared/infra/media/image-reading.server";',
      'import { z } from "./image-review.server";',
      "const r = asset.reading;",
      "d.reading?.resembles",
      "const t = dispatch.imageText;",
      "asset.kindCheck?.shares",
    ];
    for (const sample of samples)
      expect(
        FORBIDDEN.some(([, re]) => re.test(sample)),
        sample,
      ).toBe(true);
    expect(FORBIDDEN.some(([, re]) => re.test("const heading = readingList;"))).toBe(false);
  });

  it.each(files)("%s reads no image reading", (file) => {
    const src = readFileSync(join(ROOT, file), "utf8");
    const found = FORBIDDEN.filter(([, re]) => re.test(src)).map(([what]) => what);
    expect(found).toEqual([]);
  });
});
