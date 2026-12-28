// @vitest-environment jsdom
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Version } from "@/features/settings/version";
import { readDeployment, recordDeployment } from "@/shared/infra/ops/deployment.server";
import { commitFromReflog } from "../../scripts/build-commit.mjs";

const fetchDeployment = vi.hoisted(() => vi.fn());
vi.mock("@/shared/infra/ops/deployment.functions", () => ({ fetchDeployment }));

const A = "a".repeat(40);
const B = "b".repeat(40);

describe("the commit an image is built from", () => {
  it("is the one the checkout moved to last", () => {
    const log = [
      `${"0".repeat(40)} ${A} N <n@x> 1 +0100\tclone: from x`,
      `${A} ${B} N <n@x> 2 +0100\tpull`,
      "",
    ].join("\n");
    expect(commitFromReflog(log)).toBe(B);
  });

  it("is empty when git's log says nothing", () => {
    expect(commitFromReflog("")).toBe("");
    expect(commitFromReflog("not a reflog")).toBe("");
  });
});

describe("the deployment the server reports", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "deployment-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("keeps the time of the first start through a restart", () => {
    const env = { DEPLOYMENT_DIR: dir };
    writeFileSync(join(dir, "commit"), A);
    recordDeployment(env, new Date("2026-12-28T10:00:00Z"));
    recordDeployment(env, new Date("2026-12-29T10:00:00Z"));
    expect(readDeployment(env)).toEqual({ commit: A, deployedAt: "2026-12-28T10:00:00.000Z" });
  });

  it("takes the commit from the build argument, but not its default", () => {
    writeFileSync(join(dir, "commit"), A);
    expect(readDeployment({ DEPLOYMENT_DIR: dir, D5_BUILD_GIT_SHA: B }).commit).toBe(B);
    expect(readDeployment({ DEPLOYMENT_DIR: dir, D5_BUILD_GIT_SHA: "unknown" }).commit).toBe(A);
  });

  it("does not let a commit left in .env hide the one the image was built from", () => {
    const env = { DEPLOYMENT_DIR: dir, D5_BUILD_GIT_SHA: "unknown", BUILD_GIT_SHA: B };
    expect(readDeployment(env).commit).toBe(B);
    writeFileSync(join(dir, "commit"), A);
    expect(readDeployment(env).commit).toBe(A);
  });

  it("knows nothing outside the image or from empty files", () => {
    expect(readDeployment({})).toEqual({ commit: null, deployedAt: null });
    writeFileSync(join(dir, "commit"), "");
    writeFileSync(join(dir, "deployed-at"), "");
    expect(readDeployment({ DEPLOYMENT_DIR: dir })).toEqual({ commit: null, deployedAt: null });
  });
});

describe("the version on the Settings page", () => {
  afterEach(cleanup);

  it("shows the commit and when it was deployed", async () => {
    fetchDeployment.mockResolvedValue({ commit: A, deployedAt: "2026-12-28T10:05:00.000Z" });
    render(<Version />);
    expect(await screen.findByText(A)).toBeTruthy();
    expect(screen.getByText("2026-12-28 10:05 UTC")).toBeTruthy();
  });

  it("says when neither was recorded", async () => {
    fetchDeployment.mockResolvedValue({ commit: null, deployedAt: null });
    render(<Version />);
    expect(await screen.findByText("Not recorded in this build")).toBeTruthy();
    expect(screen.getByText("Not recorded on this server")).toBeTruthy();
  });

  it("says why it could not be read", async () => {
    fetchDeployment.mockRejectedValue(new Error("offline"));
    render(<Version />);
    expect((await screen.findByRole("alert")).textContent).toContain("offline");
  });
});
