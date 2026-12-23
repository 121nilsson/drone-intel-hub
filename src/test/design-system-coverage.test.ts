import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  );

/** Drawn only as a part of another component, or not drawn at all. */
const NOT_SHOWN_ALONE = new Set(["DensityProvider", "ThemeProvider", "TimelineNode"]);

// The page is where a shared component is found before a second one is written.
it("shows every shared component on the design-system page", () => {
  const page = files("src/features/design-system")
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");
  const missing = files("src/shared/ui")
    .filter((f) => f.endsWith(".tsx"))
    .flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/^export (?:function|const) ([A-Z][a-z]\w+)/gm)].map(
        (m) => m[1]!,
      ),
    )
    .filter((name) => !NOT_SHOWN_ALONE.has(name) && !new RegExp(`\\b${name}\\b`).test(page));
  expect(missing).toEqual([]);
});
