// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Plus } from "lucide-react";
import { CompactList, CompactRow } from "@/shared/ui/compact-list";
import { CountryFlag } from "@/shared/ui/country-badge";
import { StandingMarks } from "@/shared/ui/primitives";
import { Timeline, TimelineItem } from "@/shared/ui/timeline";

afterEach(cleanup);

it("shows a toggle only on a row that has something to open", () => {
  render(
    <CompactList>
      <CompactRow title="Closed" />
      <CompactRow title="Opens" label="Reports of range">
        Weekly digest
      </CompactRow>
    </CompactList>,
  );
  const toggle = screen.getByRole("button", { name: "Reports of range" });
  expect(screen.getAllByRole("button")).toHaveLength(1);
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByText("Weekly digest")).toBeNull();
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText("Weekly digest")).toBeInTheDocument();
});

it("replaces the summary of a timeline item with its full text when opened", () => {
  render(
    <Timeline>
      <TimelineItem icon={Plus} kind="New system" title="A" summary="Short" label="Details for A">
        The full text
      </TimelineItem>
    </Timeline>,
  );
  expect(screen.getByRole("img", { name: "New system" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Details for A" }));
  expect(screen.queryByText("Short")).toBeNull();
  expect(screen.getByText("The full text")).toBeInTheDocument();
});

it("names both standings of a figure that is unconfirmed and disputed", () => {
  render(<StandingMarks unconfirmed disputed />);
  expect(screen.getByRole("img", { name: "Unconfirmed" })).toBeInTheDocument();
  expect(screen.getByRole("img", { name: "Disputed" })).toBeInTheDocument();
});

it("names the country of a flag, and says when the origin is not known", () => {
  render(
    <>
      <CountryFlag code="IQ" />
      <CountryFlag code="??" />
    </>,
  );
  expect(screen.getByRole("img", { name: "Iraq" })).toBeInTheDocument();
  expect(screen.getByRole("img", { name: "Unknown origin" })).toBeInTheDocument();
});
