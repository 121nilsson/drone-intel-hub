import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  ALERTS_FROM,
  notableAlerts,
  notableItems,
  notableRecords,
  type JobHealth,
  type NotableEvent,
  type NotableInput,
} from "@/entities/ops/notable";
import type { BudgetStatus } from "@/entities/ops/ai-budget";
import { atomFeed, xmlText } from "@/entities/ops/atom";
import { SCHEDULED_TASKS } from "@/shared/contracts/scheduled-tasks";
import {
  AUTONOMY_EVENT_KINDS,
  HEARTBEAT_EVENT_KINDS,
  WITHDRAWAL_OF,
} from "@/shared/contracts/verification";
import { AUTONOMY_SWITCHES } from "@/shared/infra/autonomy/switches.server";
import { EVENT_CATEGORY, EVENT_LABELS } from "@/features/autonomy/event-labels";
import { readJobs, stallFrom } from "@/shared/infra/notify/notable.server";
import { nullTaskRunRepo } from "@/shared/infra/null-repos/taskRuns";
import { setServerServices } from "@/shared/infra/server-services.server";
import { syncOutcome } from "@/shared/infra/task-runs.server";

const NOW = new Date("2026-12-12T10:00:00Z");
const HOUR = 3_600_000;

const job = (o: Partial<JobHealth> = {}): JobHealth => ({
  name: "identity:merges",
  label: "Merge identity",
  periodMs: HOUR,
  lastStartedAt: new Date(NOW.getTime() - 10 * 60_000).toISOString(),
  failedStreak: 0,
  ...o,
});

const input = (o: Partial<NotableInput> = {}): NotableInput => ({
  now: NOW,
  events: [],
  jobs: [job()],
  paused: [],
  ceilings: [{ name: "Reader (input)", used: 10, ceiling: 100, unit: "input tokens" }],
  ...o,
});

const ev = (o: Partial<NotableEvent>): NotableEvent => ({
  id: "e1",
  at: "2026-12-12T09:00:00Z",
  action: "merge_auto_applied",
  targetCollection: "drones",
  targetId: "d-1",
  reason: "two sources say the names are equivalent",
  ...o,
});

describe("alerts", () => {
  it("raises none when all is well", () => {
    expect(notableAlerts(input())).toEqual([]);
  });

  it("raises one for a job whose last two runs failed, and not for one failure", () => {
    expect(notableAlerts(input({ jobs: [job({ failedStreak: 1 })] }))).toEqual([]);
    const [a] = notableAlerts(input({ jobs: [job({ failedStreak: 2, lastError: "boom" })] }));
    expect(a).toMatchObject({
      class: "alert",
      id: "alert:job-failing:identity:merges",
      link: "/operations#jobs",
    });
    expect(a!.summary).toContain("boom");
  });

  it("raises one for a job overdue by more than two periods, not for two", () => {
    const at = (h: number) => new Date(NOW.getTime() - h * HOUR).toISOString();
    expect(notableAlerts(input({ jobs: [job({ lastStartedAt: at(2) })] }))).toEqual([]);
    const [a] = notableAlerts(input({ jobs: [job({ lastStartedAt: at(3) })] }));
    expect(a!.id).toBe("alert:job-overdue:identity:merges");
  });

  it("raises one for a job that is on and has done no work for a week and a period", () => {
    const at = (h: number) => new Date(NOW.getTime() - h * HOUR).toISOString();
    const idle = (output: JobHealth["output"], o: Partial<JobHealth> = {}) =>
      notableAlerts(input({ jobs: [job({ ...o, ...(output ? { output } : {}) })] }));
    expect(idle({ firstAt: at(700), lastOkAt: at(168) })).toEqual([]);
    expect(idle({ firstAt: at(168) })).toEqual([]);
    expect(idle(undefined)).toEqual([]);
    const [a] = idle({ firstAt: at(700), lastSaid: "no search provider configured" });
    expect(a).toMatchObject({ id: "alert:job-idle:identity:merges", link: "/operations#jobs" });
    expect(a!.summary).toContain("has done no work in any run since");
    expect(a!.summary).toContain("no search provider configured");
    expect(idle({ firstAt: at(700), lastOkAt: at(170) })[0]!.summary).toContain(
      "last did its work",
    );
    // One cause is one alert, whatever the number of jobs it stops.
    const same = ["a", "b"].map((name) =>
      job({ name, output: { firstAt: at(700), lastSaid: "no AI key" } }),
    );
    const one = notableAlerts(input({ jobs: same }));
    expect(one).toHaveLength(1);
    expect(one[0]!.summary).toMatch(/^b too\. a is on/);
    // One alert a job: a failing one is not also idle.
    expect(idle({ firstAt: at(700) }, { failedStreak: 2 }).map((x) => x.id)).toEqual([
      "alert:job-failing:identity:merges",
    ]);
  });

  it("reads what each job has given, and leaves out one that is off, paused or not set up", async () => {
    vi.stubEnv("NOTIFY_WEBHOOK_URL", "");
    const merges = SCHEDULED_TASKS.find((t) => t.name === "identity:merges")!;
    vi.stubEnv(AUTONOMY_SWITCHES[merges.switch as keyof typeof AUTONOMY_SWITCHES].env, "off");
    const firstAt = new Date("2026-11-12T00:00:00Z");
    const lastOkAt = new Date("2026-12-12T09:00:00Z");
    const lastOffAt = new Date("2026-12-20T02:17:00Z");
    const run = (task: string, summary: string) => ({
      task,
      trigger: "schedule" as const,
      startedAt: lastOkAt,
      durationMs: 1,
      status: "skipped" as const,
      summary,
      error: null,
    });
    setServerServices({
      taskRuns: {
        ...nullTaskRunRepo,
        recent: async () => [
          run("spec-keys:review", "asking paused: 14 of the last 20 applied were reversed; paused"),
          run("sources:sync", "every source is resting"),
        ],
        // The Wikidata loop's environment switch was off until the 20th.
        productive: async () =>
          SCHEDULED_TASKS.map((t) => ({
            task: t.name,
            firstAt,
            lastOkAt,
            ...(t.name === "evaluation:external" ? { lastOffAt } : {}),
          })),
      },
    });
    try {
      const jobs = await readJobs();
      const of = (name: string) => jobs.find((j) => j.name === name);
      expect(of("sources:sync")!.output).toEqual({
        firstAt: firstAt.toISOString(),
        lastOkAt: lastOkAt.toISOString(),
        lastSaid: "every source is resting",
      });
      expect(of("evaluation:external")!.output).toEqual({ firstAt: lastOffAt.toISOString() });
      expect(of("identity:merges")!.output).toBeUndefined();
      expect(of("spec-keys:review")!.output).toBeUndefined();
      expect(of("ops:notify")).toBeUndefined();
      // Off until its button is pressed, and nobody has pressed it.
      expect(of("incidents:read")!.output).toBeUndefined();
    } finally {
      setServerServices(null);
      vi.unstubAllEnvs();
    }
  });

  it("says of each field of the input which alerts are raised from it", () => {
    const spent = {
      daily: { remaining: 0, weeklyRemaining: 0 },
      rawRemaining: 0,
    } as unknown as BudgetStatus["limits"]["input"];
    const old = new Date(NOW.getTime() - 20 * 24 * HOUR).toISOString();
    const run = { id: "1", trigger: "schedule", startedAt: old, finishedAt: old };
    const all = input({
      jobs: [
        job({ name: "a", failedStreak: 2 }),
        job({ name: "b", lastStartedAt: old }),
        job({ name: "c", output: { firstAt: old } }),
      ],
      paused: [{ category: "merges", reason: "r" }],
      ceilings: [{ name: "Reader", used: 1, ceiling: 1, unit: "tokens" }],
      providerOutage: { until: new Date(NOW.getTime() + HOUR).toISOString(), level: 1 },
      backups: [{ ...run, status: "failed" }],
      budgets: [
        { account: "x", provider: "p", error: "Budget storage unavailable" },
        {
          account: "y",
          provider: "q",
          estimated: false,
          incomplete: 0,
          nextDay: "d",
          nextWeek: "w",
          limits: { input: spent, output: spent },
        },
      ],
      rereadHold: { pipeline: "v2", since: old, until: old },
      collectionStall: { since: old, summary: "s" },
    });
    const keys = (i: NotableInput) => notableAlerts(i).map((a) => a.key);
    for (const [field, begins] of Object.entries(ALERTS_FROM)) {
      const without = { ...all, [field]: Array.isArray(all[field as "jobs"]) ? [] : undefined };
      const lost = keys(all).filter((k) => !keys(without).includes(k));
      expect(lost.length, field).toBeGreaterThan(0);
      expect(
        keys(all).filter((k) => begins.some((b) => k.startsWith(b))),
        field,
      ).toEqual(lost);
    }
    const known = Object.values(ALERTS_FROM).flat();
    expect(keys(all).filter((k) => !known.some((b) => k.startsWith(b)))).toEqual([]);
  });

  it("raises one for a loop paused by its reversal rate", () => {
    const [a] = notableAlerts(
      input({
        paused: [{ category: "merges", reason: "6 of the last 10 applied were reversed; paused" }],
      }),
    );
    expect(a).toMatchObject({ id: "alert:loop-paused:merges", link: "/ledger" });
  });

  it("raises one for a daily token ceiling reached", () => {
    const [a] = notableAlerts(
      input({
        ceilings: [
          {
            name: "Reader",
            used: 100,
            ceiling: 100,
            unit: "weighted output tokens",
            resets: "2026-12-23T21:55:00.000Z",
          },
        ],
      }),
    );
    expect(a).toMatchObject({ link: "/operations#ceilings" });
    expect(JSON.stringify(a)).toContain("2026-12-23 21:55 UTC");
  });

  it("raises one while the newest sync that ran found collection stalled, since the first such run", () => {
    const run = (minutesAgo: number, status: string, summary?: string) => ({
      task: "sources:sync",
      startedAt: new Date(NOW.getTime() - minutesAgo * 60_000),
      status,
      ...(summary ? { summary } : {}),
    });
    const stalled = syncOutcome({
      ran: true,
      reason: "Collected 0 sources",
      alert: "Collection stalled: 70 of 98 sources are paused after failing",
    });
    expect(stalled.status).toBe("alert");
    expect(syncOutcome({ ran: true, reason: "Collected 3 sources" }).status).toBe("ok");
    expect(syncOutcome({ ran: false, reason: "Throttled", alert: "x" }).status).toBe("skipped");

    const stall = stallFrom([
      run(1, "running"),
      run(5, "skipped"),
      run(15, "alert", stalled.summary),
      run(30, "alert", stalled.summary),
      run(45, "ok", "Collected 70 sources"),
      run(60, "alert", stalled.summary),
      { ...run(2, "alert", "another job"), task: "evaluation:health" },
    ]);
    expect(stall).toEqual({
      since: new Date(NOW.getTime() - 30 * 60_000).toISOString(),
      summary: "Collection stalled: 70 of 98 sources are paused after failing.",
    });
    const [a] = notableAlerts(input({ collectionStall: stall! }));
    expect(a).toMatchObject({ id: "alert:collection-stalled", link: "/sources" });
    expect(a!.summary).toContain("70 of 98 sources are paused");

    expect(stallFrom([run(1, "ok"), run(15, "alert", stalled.summary)])).toBeUndefined();
    expect(stallFrom([])).toBeUndefined();
  });

  it("raises one while the sync backs off for a provider outage, and not after", () => {
    const until = new Date(NOW.getTime() + 600_000).toISOString();
    expect(notableAlerts(input({ providerOutage: { until, level: 2 } }))[0]!.id).toBe(
      "alert:provider-outage",
    );
    const past = new Date(NOW.getTime() - 600_000).toISOString();
    expect(notableAlerts(input({ providerOutage: { until: past, level: 2 } }))).toEqual([]);
  });
});

describe("the record", () => {
  it("turns a decision into an item with its reason and a link to the system", () => {
    const [r] = notableRecords([ev({})], WITHDRAWAL_OF);
    expect(r).toMatchObject({
      class: "record",
      id: "event:e1",
      title: "Entries merged",
      link: "/systems/d-1",
      action: "merge_auto_applied",
    });
    expect(r!.summary).toContain("equivalent");
  });

  it("lists withdrawals, but not heartbeats, per-claim votes or its own sends", () => {
    const events = [
      ev({ id: "w", action: "merge_auto_unapplied" }),
      ev({ id: "h", action: "identity_invariants_run", targetId: "catalogue" }),
      ev({ id: "v", action: "entailment_vote_applied" }),
      ev({ id: "vw", action: "entailment_vote_unapplied" }),
      ev({ id: "n", action: "notification_sent" }),
    ];
    expect(notableRecords(events, WITHDRAWAL_OF).map((i) => i.id)).toEqual(["event:w"]);
  });

  it("sorts alerts and the record together, newest first, capped", () => {
    const items = notableItems(
      input({
        events: [
          ev({ id: "a", at: "2026-12-12T01:00:00Z" }),
          ev({ id: "b", at: "2026-12-12T02:00:00Z" }),
        ],
        jobs: [job({ failedStreak: 3, lastFailedAt: "2026-12-12T03:00:00Z" })],
      }),
      WITHDRAWAL_OF,
      2,
    );
    expect(items.map((i) => i.id)).toEqual(["alert:job-failing:identity:merges", "event:b"]);
  });
});

describe("the Atom document", () => {
  const hostile = 'x ]]> <script>alert("1")</script> & <![CDATA[ \u0001 end';
  const items = notableRecords([ev({ reason: hostile })], WITHDRAWAL_OF);
  const xml = atomFeed(
    [...notableAlerts(input({ jobs: [job({ failedStreak: 2, lastError: hostile })] })), ...items],
    "https://hub.example/",
    NOW,
  );

  it("cannot be broken by hostile text in a reason", () => {
    expect(xml).not.toContain("<script>");
    expect(xml).not.toContain("]]>");
    expect(xml).not.toContain("\u0001");
    expect(xml).toContain("&lt;script&gt;");
    expect(xml).toContain("&amp;");
    // Every "<" that opens something is one of the tags the builder wrote.
    const tags = [...xml.matchAll(/<(\/?[a-z?][^ >/]*)/g)].map((m) => m[1]);
    expect(new Set(tags)).toEqual(
      new Set([
        "?xml",
        "feed",
        "id",
        "title",
        "updated",
        "link",
        "entry",
        "category",
        "summary",
        "/id",
        "/title",
        "/updated",
        "/entry",
        "/summary",
        "/feed",
      ]),
    );
  });

  it("carries stable ids, absolute links and marks the alert in the title", () => {
    expect(xml).toContain("<id>urn:drone-intel-hub:event:e1</id>");
    expect(xml).toContain("<id>urn:drone-intel-hub:alert:job-failing:identity:merges</id>");
    expect(xml).toContain('<link href="https://hub.example/systems/d-1"/>');
    expect(xml).toContain("<title>[ALERT] Job failing: Merge identity</title>");
    expect(atomFeed(items, "https://hub.example", NOW)).toContain("urn:drone-intel-hub:event:e1");
  });

  it("escapes the five markup characters", () => {
    expect(xmlText(`<a href="x">'&'</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;",
    );
  });
});

describe("the job and the event kind", () => {
  it("the job runs hourly at minute 2 and names a defined switch", () => {
    const t = SCHEDULED_TASKS.find((x) => x.name === "ops:notify")!;
    expect(t.cron).toBe("2 * * * *");
    expect(t.switch).toBe("notify");
    expect(Object.keys(AUTONOMY_SWITCHES)).toContain("notify");
    expect(AUTONOMY_SWITCHES.notify.default).toBe(true);
  });

  it("notification_sent is a kept decision, labelled, and written by the notifier", () => {
    expect(AUTONOMY_EVENT_KINDS).toContain("notification_sent");
    expect(HEARTBEAT_EVENT_KINDS).not.toContain("notification_sent");
    expect(EVENT_LABELS["notification_sent"]).toBeTruthy();
    expect(EVENT_CATEGORY["notification_sent"]).toBeTruthy();
    expect(readFileSync("src/shared/infra/notify/notifier.server.ts", "utf8")).toContain(
      'action: "notification_sent"',
    );
  });
});
