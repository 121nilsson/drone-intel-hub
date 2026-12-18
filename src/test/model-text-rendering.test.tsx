// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Prose } from "@/shared/ui/prose";
import { SummaryText } from "@/shared/ui/summary-text";

afterEach(cleanup);

/**
 * Model-written text (briefs, summaries, rationales) is output over untrusted posts. A link or an
 * image in it must stay plain text, so a post cannot make the catalogue load a tracking pixel or
 * offer a reader a click to a page the post chose.
 */
const HOSTILE = [
  "- See [click here](http://evil.example/phish) for the **range**.",
  "![x](http://evil.example/p.png)",
  "<img src=x onerror=alert(1)>",
  '<script>alert(1)</script> <a href="http://evil.example">link</a>',
  '<iframe src="http://evil.example"></iframe> http://evil.example/bare',
].join("\n");

describe("model-written text as rendered", () => {
  it("SummaryText makes no anchor, image, script, frame or other element out of it", () => {
    const { container } = render(<SummaryText text={HOSTILE} />);
    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector("[onerror]")).toBeNull();
    // The markup is shown as the characters it was written with.
    expect(container.textContent).toContain("[click here](http://evil.example/phish)");
    expect(container.textContent).toContain("![x](http://evil.example/p.png)");
    expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
    // Only the elements the component itself draws exist.
    const tags = new Set([...container.querySelectorAll("*")].map((e) => e.tagName));
    for (const t of tags) expect(["DIV", "P", "UL", "LI", "STRONG", "H3"]).toContain(t);
  });

  it("a list item rendered as the brief's lists are is plain text too", () => {
    const items = [
      "[click](http://evil.example)",
      "![x](http://evil.example/p.png)",
      "<img src=x onerror=1>",
    ];
    const { container } = render(
      <Prose>
        <ul>
          {items.map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ul>
      </Prose>,
    );
    expect(container.querySelector("a, img, script, iframe, [onerror]")).toBeNull();
    expect(container.querySelectorAll("li")).toHaveLength(3);
    expect(container.textContent).toContain("<img src=x onerror=1>");
  });
});
