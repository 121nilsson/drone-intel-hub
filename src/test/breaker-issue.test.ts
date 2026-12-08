import { afterEach, describe, expect, it, vi } from "vitest";
import { breakerIssueBody, openBreakerIssue } from "@/shared/infra/identity/breaker-issue.server";

const issue = {
  category: "merges",
  capReason: "reversal rate 40 % over 10 decisions",
  withdrawn: ["merge:x-geran"],
  violations: { alias_one_group: 1 },
  at: "2026-12-09T02:30:00.000Z",
};

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => vi.unstubAllEnvs());

describe("the breaker's issue", () => {
  it("sends nothing unless a repository and a token are set", async () => {
    const fetchImpl = vi.fn();
    expect(await openBreakerIssue(issue, fetchImpl as unknown as typeof fetch)).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("carries structured data only", () => {
    const { title, body } = breakerIssueBody(issue);
    expect(title).toBe("Identity breaker paused: merges");
    const json = JSON.parse(body.split("```json\n")[1]!.split("\n```")[0]!);
    expect(Object.keys(json).sort()).toEqual([
      "at",
      "capReason",
      "category",
      "violations",
      "withdrawn",
    ]);
  });

  it("opens one issue per category, not again while one is open", async () => {
    vi.stubEnv("BREAKER_ISSUE_REPO", "owner/repo");
    vi.stubEnv("BREAKER_ISSUE_TOKEN", "t");
    const posted: unknown[] = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        posted.push(JSON.parse(String(init.body)));
        return reply(201, {});
      }
      return reply(200, posted.length ? [{ title: "Identity breaker paused: merges" }] : []);
    });
    const f = fetchImpl as unknown as typeof fetch;
    expect(await openBreakerIssue(issue, f)).toBe(true);
    expect(await openBreakerIssue(issue, f)).toBe(false);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ labels: ["identity-breaker"] });
  });

  it("never fails the run when GitHub cannot be reached", async () => {
    vi.stubEnv("BREAKER_ISSUE_REPO", "owner/repo");
    vi.stubEnv("BREAKER_ISSUE_TOKEN", "t");
    const failing = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await openBreakerIssue(issue, failing)).toBe(false);
  });
});
