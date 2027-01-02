import { describe, expect, it, vi } from "vitest";

// A database that is configured and answers nothing: every store is missing, so every read fails.
vi.mock("@/shared/infra/server-services.server", () => ({
  serverServices: () => ({ backend: { capabilities: { sql: true } } }),
}));

import {
  ALERTS_FROM,
  notableAlerts,
  type JobHealth,
  type NotableInput,
} from "@/entities/ops/notable";
import type { SentRecord } from "@/entities/ops/notify-plan";
import { readNotableInput } from "@/shared/infra/notify/notable.server";
import { runNotify, type NotifyDeps } from "@/shared/infra/notify/notifier.server";
import { checkWebhookUrl, postWebhook } from "@/shared/infra/notify/webhook.server";

const URL_OK = "https://hooks.example/abc";
const failing: JobHealth = {
  name: "identity:merges",
  label: "Merge identity",
  periodMs: 3_600_000,
  failedStreak: 2,
  lastFailedAt: "2026-12-12T04:50:00Z",
  lastError: "boom",
};

function world(
  o: {
    jobs?: JobHealth[];
    hour?: number;
    sent?: SentRecord[];
    webhook?: string | undefined;
    on?: boolean;
    status?: number;
  } = {},
) {
  const sent: SentRecord[] = o.sent ?? [];
  const bodies: { text: string; kind: string; title: string; items: unknown[] }[] = [];
  const state = {
    status: o.status ?? 200,
    jobs: o.jobs ?? [failing],
    hour: o.hour ?? 5,
    on: o.on ?? true,
    /** What the run reads besides the jobs, or in their place. */
    input: {} as Partial<NotableInput>,
  };
  const fetchImpl = vi.fn(async (_u: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response("", { status: state.status });
  });
  const deps: NotifyDeps = {
    switchOn: () => state.on,
    env: () => ({
      webhookUrl: "webhook" in o ? o.webhook : URL_OK,
      publicBaseUrl: "https://hub.example",
    }),
    now: () => new Date(Date.UTC(2026, 11, 12, state.hour, 2)),
    fetchImpl: fetchImpl as unknown as typeof fetch,
    readInput: async (now): Promise<NotableInput> => ({
      now,
      events: [],
      jobs: state.jobs,
      paused: [],
      ceilings: [],
      ...state.input,
    }),
    readSent: async () => [...sent],
    readDecisions: async () => [
      {
        id: "1",
        at: "2026-12-12T01:00:00Z",
        action: "merge_auto_applied",
        targetId: "d",
        reason: "r",
      },
    ],
    recordSent: async (r) => {
      sent.push(r);
      return true;
    },
  };
  return { deps, sent, bodies, fetchImpl, state };
}

describe("the notifier", () => {
  it("sends a new alert once, with text, title, kind and items", async () => {
    const w = world();
    const r = await runNotify(w.deps);
    expect(r.alertsSent).toBe(1);
    expect(w.bodies[0]).toMatchObject({ kind: "alert", title: "Job failing: Merge identity" });
    expect(w.bodies[0]!.text).toContain("https://hub.example/operations#jobs");
    expect(w.bodies[0]!.items).toHaveLength(1);
    expect(w.sent).toMatchObject([{ kind: "alert", key: "alert:job-failing:identity:merges" }]);
    await runNotify(w.deps);
    expect(w.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("repeats a standing alert after a day, not before", async () => {
    const w = world();
    await runNotify(w.deps);
    w.state.hour = 23;
    await runNotify(w.deps);
    const alertSends = () => w.bodies.filter((b) => b.kind === "alert").length;
    expect(alertSends()).toBe(1);
    w.sent[0]!.at = "2026-12-11T04:00:00Z";
    await runNotify(w.deps);
    expect(alertSends()).toBe(2);
  });

  it("sends resolved when it clears, once", async () => {
    const w = world();
    await runNotify(w.deps);
    w.state.jobs = [{ ...failing, failedStreak: 0 }];
    const r = await runNotify(w.deps);
    expect(r.resolvedSent).toBe(1);
    expect(w.bodies[1]!.text).toContain("Resolved: Job failing: Merge identity");
    await runNotify(w.deps);
    expect(w.fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("sends the digest once a day, after 06:00 UTC, not before", async () => {
    const w = world({ jobs: [], hour: 5 });
    await runNotify(w.deps);
    expect(w.fetchImpl).not.toHaveBeenCalled();
    w.state.hour = 6;
    const r = await runNotify(w.deps);
    expect(r.digestSent).toBe(true);
    expect(w.bodies[0]).toMatchObject({ kind: "digest" });
    expect(w.bodies[0]!.text).toContain("1 merge auto applied");
    expect(w.sent[0]).toMatchObject({ kind: "digest", key: "digest:2026-12-12" });
    w.state.hour = 9;
    await runNotify(w.deps);
    expect(w.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("retries a failed send next run and never marks it sent", async () => {
    const w = world({ status: 500 });
    const r = await runNotify(w.deps);
    expect(r.failed).toHaveLength(1);
    expect(w.sent).toEqual([]);
    w.state.status = 200;
    expect((await runNotify(w.deps)).alertsSent).toBe(1);
    expect(w.sent).toHaveLength(1);
  });

  it("sends nothing with the switch off or no address", async () => {
    const off = world({ on: false });
    expect((await runNotify(off.deps)).ran).toBe(false);
    const none = world({ webhook: undefined });
    const r = await runNotify(none.deps);
    expect(r).toMatchObject({ ran: false });
    expect(r.reason).toContain("NOTIFY_WEBHOOK_URL is not set");
    expect(off.fetchImpl).not.toHaveBeenCalled();
    expect(none.fetchImpl).not.toHaveBeenCalled();
  });

  it("standing alerts come from the same function the feed uses", () => {
    expect(
      notableAlerts({ now: new Date(), events: [], jobs: [failing], paused: [], ceilings: [] }),
    ).toHaveLength(1);
  });
});

describe("a read that fails", () => {
  const NO_JOB_LOG: Partial<NotableInput> = {
    jobs: [],
    unread: [{ what: "the job log", alerts: ALERTS_FROM.jobs }],
  };

  it("resolves nothing it would have shown, and forgets nothing", async () => {
    const w = world();
    await runNotify(w.deps);
    w.state.input = NO_JOB_LOG;
    const r = await runNotify(w.deps);
    expect(r).toMatchObject({ alertsSent: 0, resolvedSent: 0 });
    expect(r.reason).toContain("could not read the job log");
    // It reads again and the alert still stands: it was told an hour ago, so nothing is sent.
    w.state.input = {};
    await runNotify(w.deps);
    expect(w.fetchImpl).toHaveBeenCalledTimes(1);
    w.state.jobs = [];
    expect((await runNotify(w.deps)).resolvedSent).toBe(1);
  });

  it("still sends and resolves what the other reads show", async () => {
    const w = world();
    w.state.input = { paused: [{ category: "merges", reason: "r" }] };
    await runNotify(w.deps);
    w.state.input = {
      ...NO_JOB_LOG,
      ceilings: [{ name: "Reader", used: 1, ceiling: 1, unit: "tokens" }],
    };
    expect(await runNotify(w.deps)).toMatchObject({ alertsSent: 1, resolvedSent: 1 });
    expect(w.bodies[1]!.text).toContain("Resolved: Loop paused: merges");
    expect(w.bodies[1]!.text).not.toContain("Job failing");
  });

  it("is named in the digest, which does not say that no alert stands", async () => {
    const w = world({ hour: 6 });
    w.state.input = NO_JOB_LOG;
    await runNotify(w.deps);
    expect(w.bodies[0]!.text).not.toContain("No alerts standing");
    expect(w.bodies[0]!.text).toContain("No alert stands among what could be read.");
    expect(w.bodies[0]!.text).toContain("Could not be read: the job log.");
  });

  it("leaves the digest as it was when all was read", async () => {
    const w = world({ hour: 6, jobs: [] });
    await runNotify(w.deps);
    expect(w.bodies[0]!.text).toMatch(/No alerts standing\.$/);
  });

  it("does not take a provider's quota for restored when its budget cannot be read", async () => {
    const at = "2026-12-12T04:02:00Z";
    const spent = (key: string): SentRecord => ({ key, kind: "alert", at, title: key });
    const w = world({
      jobs: [],
      sent: [
        spent("alert:ai-budget:account:acc:output"),
        spent("alert:ai-budget:provider:deep:input"),
        spent("alert:ai-budget:provider:other:input"),
      ],
    });
    w.state.input = {
      budgets: [{ account: "acc", provider: "deep", error: "Budget storage unavailable" }],
    };
    expect(await runNotify(w.deps)).toMatchObject({ alertsSent: 1, resolvedSent: 1 });
    expect(w.bodies[0]!.text).toContain("Resolved: alert:ai-budget:provider:other:input");
  });

  it("resolves an account's alert when another provider on the account was read", async () => {
    const at = "2026-12-12T04:02:00Z";
    const spent = (key: string): SentRecord => ({ key, kind: "alert", at, title: key });
    const w = world({
      jobs: [],
      sent: [
        spent("alert:ai-budget:account:acc:output"),
        spent("alert:ai-budget:provider:deep:input"),
      ],
    });
    const left = { daily: null, rawRemaining: 5 };
    w.state.input = {
      budgets: [
        { account: "acc", provider: "deep", error: "Invalid budget configuration" },
        {
          account: "acc",
          provider: "other",
          estimated: false,
          incomplete: 0,
          nextDay: "d",
          nextWeek: "w",
          limits: { input: left, output: left },
        },
      ],
    };
    expect((await runNotify(w.deps)).resolvedSent).toBe(1);
    expect(w.bodies[0]!.text).toContain("Resolved: alert:ai-budget:account:acc:output");
    expect(w.bodies[0]!.text).not.toContain("provider:deep:input");
  });

  it("resolves nothing at all when no store answers", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const sent = Object.values(ALERTS_FROM)
      .flat()
      .map((key): SentRecord => ({ key, kind: "alert", at: "2026-12-12T04:02:00Z" }));
    const w = world({ hour: 6, sent });
    w.deps.readInput = readNotableInput;
    const r = await runNotify(w.deps);
    log.mockRestore();
    expect(r).toMatchObject({ alertsSent: 0, resolvedSent: 0, digestSent: true });
    for (const what of ["the ledger's decisions", "the ceilings", "the backup runs"])
      expect(w.bodies[0]!.text).toContain(what);
  });
});

describe("the webhook address", () => {
  it("refuses http to a non-local host and non-http schemes, allows https and local http", () => {
    expect(checkWebhookUrl("http://hooks.example/x").ok).toBe(false);
    expect(checkWebhookUrl("ftp://localhost/x").ok).toBe(false);
    expect(checkWebhookUrl("nonsense").ok).toBe(false);
    expect(checkWebhookUrl("https://hooks.example/x").ok).toBe(true);
    expect(checkWebhookUrl("http://localhost:9/x").ok).toBe(true);
    expect(checkWebhookUrl("http://127.0.0.1:9/x").ok).toBe(true);
  });

  it("makes no request for a refused address", async () => {
    const f = vi.fn();
    const r = await postWebhook(
      "http://hooks.example/x",
      { text: "", title: "", kind: "alert", items: [] },
      f as unknown as typeof fetch,
    );
    expect(r.ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it("does not follow a redirect, and sets a timeout", async () => {
    const f = vi.fn(
      async () => new Response("", { status: 302, headers: { location: "https://evil.example/" } }),
    );
    const r = await postWebhook(
      URL_OK,
      { text: "t", title: "t", kind: "alert", items: [] },
      f as unknown as typeof fetch,
    );
    expect(r.ok).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
    const init = (f.mock.calls as unknown as [string, RequestInit][])[0]![1];
    expect(init.redirect).toBe("manual");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("never puts the address in an error", async () => {
    const f = vi.fn(async () => {
      throw new Error(`connect failed ${URL_OK}`);
    });
    const r = await postWebhook(
      URL_OK,
      { text: "t", title: "t", kind: "alert", items: [] },
      f as unknown as typeof fetch,
    );
    expect(JSON.stringify(r)).not.toContain("hooks.example");
  });
});
