// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Drone } from "@/entities/drone/types";
import type { SystemPicture } from "@/entities/media/system-picture";
import { CatalogCard } from "@/features/catalog/catalog-rows";
import { STORED_NAMES } from "./fixtures/stored-names";

const fetchMediaAssets = vi.hoisted(() => vi.fn());
vi.mock("@/shared/infra/media/media.functions", () => ({ fetchMediaAssets }));
vi.mock("@/shared/infra/use-services", () => ({ useSystemNames: () => STORED_NAMES }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
afterEach(cleanup);

const d = {
  id: "a",
  name: "Alpha",
  aliases: [],
  operators: [],
  rf: [],
  specs: [],
  domain: "Air",
  origin: "SE",
} as unknown as Drone;
const pictures = [
  { media: { url: "", kind: "photo", asset: "p" }, sourceName: "Outlet", copies: ["p"] },
].map((p) => ({ ...p, filed: new Map() })) as SystemPicture[];

const card = async (kind: string) => {
  let answer!: (v: unknown) => void;
  fetchMediaAssets.mockReturnValueOnce(new Promise((r) => (answer = r)));
  const { container } = render(<CatalogCard d={d} pictures={pictures} />);
  const article = container.querySelector("article")!;
  // The space is kept, without a picture, until the reading is known.
  expect(article.childElementCount).toBe(2);
  expect(article.querySelector("img")).toBeNull();
  answer([{ id: "p", reading: { kind } }]);
  return article;
};

it("a card shows its picture once it is known to show a system", async () => {
  const article = await card("system_photo");
  await waitFor(() => expect(article.querySelector("img")).not.toBeNull());
});

it("a card gives up the picture's space when it is one of people", async () => {
  const article = await card("people");
  await waitFor(() => expect(article.childElementCount).toBe(1));
});
