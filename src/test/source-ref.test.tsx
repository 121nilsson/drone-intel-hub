// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ExternalSourceLink, SourceRef } from "@/shared/ui/links";

afterEach(cleanup);

describe("a source with an address", () => {
  it("is a link to a web page", () => {
    render(<SourceRef source="The outlet" href="https://example.com/post" />);
    expect(screen.getByRole("link")).toHaveAttribute("href", "https://example.com/post");
  });

  it.each(["data:text/html,<script>alert(1)</script>", "javascript:alert(1)", "//example.com"])(
    "is only its name where a feed gave %s",
    (href) => {
      render(<SourceRef source="The outlet" href={href} />);
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.getByText("The outlet")).toBeVisible();
      render(<ExternalSourceLink href={href}>The post</ExternalSourceLink>);
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.getByText("The post")).toBeVisible();
    },
  );
});
