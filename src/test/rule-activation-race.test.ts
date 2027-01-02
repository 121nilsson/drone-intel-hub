import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Candidate } from "@/entities/drone/types";
import type { DecisionKind } from "@/shared/contracts/rules-repo";
import { emptySnapshot, setActiveRuleSnapshot } from "@/shared/contracts/rules";
import { setServerServices } from "@/shared/infra/server-services.server";

/**
 * A rule can be moved by someone else between the moment a shadow run reads it and the moment the
 * run activates it: an analyst rejects it, or an overlapping run (manual and cron) activates it
 * first. The store below keeps one status per rule and applies the adapter's own SQL to it, so
 * these tests fail if either the update loses its guard or the caller ignores the answer.
 */
const store = vi.hoisted(() => {
  const status = new Map<string, string>();
  const tag = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.join("?").replace(/\s+/g, " ").trim();
    if (!sql.startsWith("update dynamic_rules set status = 'active'"))
      throw new Error(`unexpected statement: ${sql}`);
    const params = [...sql.matchAll(/(\w+) = (?:any\()?\?/g)].map((m) => m[1]);
    const id = values[params.indexOf("id")] as string;
    const from = values[params.indexOf("status")] as string[] | undefined;
    const now = status.get(id);
    if (now === undefined || (from && !from.includes(now))) return Promise.resolve([]);
    status.set(id, "active");
    return Promise.resolve([{ id }]);
  };
  return { status, tag };
});

vi.mock("@/shared/infra/postgres/db.server", () => ({
  dbConfigured: () => true,
  db: () => store.tag,
}));
vi.mock("@/shared/infra/autonomy/ledger.server", () => ({ recordAutonomyEvent: vi.fn() }));
// The sandbox always passes; `during` is what happens elsewhere while it reads the corpus, and
// when a run asks for the activation lock ("busy": the wait timed out).
const during = vi.hoisted(() => ({
  sandbox: async (_id: string): Promise<void> => {},
  lock: (): "busy" | "free" => "free",
}));
vi.mock("@/shared/infra/evaluation/rule-sandbox-sandbox.server", () => ({
  sandboxRule: async (id: string) => {
    await during.sandbox(id);
    return { ok: true, result: { passed: true, regressions: [], reasons: ["passed"] } };
  },
}));

import { recordAutonomyEvent } from "@/shared/infra/autonomy/ledger.server";
import { activateRule } from "@/shared/infra/evaluation/rule-sandbox-activation.server";
import { runShadow } from "@/shared/infra/evaluation/rule-sandbox-shadow.server";
import { resetRuleRegistry } from "@/shared/infra/heuristics/rule-registry.server";
import { createPostgresRuleTransitions } from "@/shared/infra/postgres/rules-repo-transitions.server";
import { fakeRulesRepo, fakeServices } from "./fake-rules-repo";

const HOUR = 3_600_000;

/** A generated rule that meets the whole promotion bar. */
const provenRule = (id: string, targetKey: string) => {
  const at = new Date(Date.now() - 72 * HOUR).toISOString();
  return {
    id,
    kind: "add_stopword",
    language: "all",
    payload: { word: `zz${id}` },
    origin: "autonomous_sandbox",
    targetKey,
    shadowMetrics: {
      evaluated: 40,
      hits: 10,
      concordant: 10,
      conflicts: 0,
      startedAt: at,
      watermark: at,
    },
  };
};

function world(rules: ReturnType<typeof provenRule>[], reports: Candidate[] = []) {
  for (const r of rules) store.status.set(r.id, "shadow");
  const decisions: { ruleId: string; decision: DecisionKind; actor: string }[] = [];
  const target = new Map(rules.map((r) => [r.id, r.targetKey]));
  let queue: Promise<unknown> = Promise.resolve();
  const fake = fakeRulesRepo({
    shadowRules: () => rules.filter((r) => store.status.get(r.id) === "shadow"),
    activeRules: () => rules.filter((r) => store.status.get(r.id) === "active"),
    candidatesSince: () => reports,
    activate: createPostgresRuleTransitions().activate,
    recordDecision: (ruleId: string, decision: DecisionKind, actor: string) => {
      decisions.push({ ruleId, decision, actor });
    },
    decisions: () =>
      decisions.map((d) => ({
        ...d,
        category: `add_stopword:${target.get(d.ruleId) ?? d.ruleId}`,
        origin: "autonomous_sandbox",
        decidedAt: new Date().toISOString(),
      })),
    autoActivatedLast24h: () => decisions.filter((d) => d.decision === "auto_activated").length,
    // One activation at a time, as the advisory lock does.
    withActivationLock: (fn: () => Promise<unknown>) => {
      if (during.lock() === "busy") return { ok: false, reason: "another activation is running" };
      const turn = queue.then(fn);
      queue = turn.catch(() => {});
      return turn;
    },
  });
  setServerServices(fakeServices(fake.repo));
  return { ...fake, decisions };
}

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("RULES_AUTOPROMOTE", "on");
  resetRuleRegistry();
  store.status.clear();
  during.sandbox = async () => {};
  during.lock = () => "free";
});

afterEach(() => {
  setServerServices(null);
  setActiveRuleSnapshot(emptySnapshot());
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("a shadow run and a rule someone else moved", () => {
  it("promotes a proven rule nobody touched", async () => {
    const w = world([provenRule("r1", "range")]);
    expect(await runShadow()).toMatchObject({ ran: true, promoted: ["r1"] });
    expect(store.status.get("r1")).toBe("active");
    expect(w.decisions).toEqual([
      { ruleId: "r1", decision: "auto_activated", actor: "autonomous" },
    ]);
    expect(w.callsOf("appendVersion")).toHaveLength(1);
    expect(recordAutonomyEvent).toHaveBeenCalledTimes(1);
  });

  it("leaves a rule rejected that an analyst rejects during the run", async () => {
    const w = world([provenRule("r1", "range")]);
    during.sandbox = async (id) => void store.status.set(id, "rejected");
    expect(await runShadow()).toMatchObject({ ran: true, promoted: [] });
    expect(store.status.get("r1")).toBe("rejected");
    expect(w.decisions).toEqual([]);
    expect(w.callsOf("appendVersion")).toHaveLength(0);
    expect(recordAutonomyEvent).not.toHaveBeenCalled();
  });

  it("activates a rule once when a manual run overlaps the cron run", async () => {
    const w = world([provenRule("r1", "range")]);
    const runs = await Promise.all([runShadow(), runShadow()]);
    // Both runs read the rule in shadow and asked to activate it; only one moved it.
    expect(w.callsOf("withActivationLock")).toHaveLength(2);
    expect(runs.flatMap((r) => r.promoted)).toEqual(["r1"]);
    expect(w.decisions).toEqual([
      { ruleId: "r1", decision: "auto_activated", actor: "autonomous" },
    ]);
    expect(w.callsOf("appendVersion")).toHaveLength(1);
    expect(recordAutonomyEvent).toHaveBeenCalledTimes(1);
  });

  it("counts the cap anew after losing a rule to an overlapping run", async () => {
    const w = world([provenRule("r1", "range"), provenRule("r2", "speed")]);
    // While this run sandboxes r1, another run activates it and a second rule: the cap is used.
    during.sandbox = async (id) => {
      if (id !== "r1") return;
      store.status.set("r1", "active");
      for (const ruleId of ["r1", "other"])
        w.decisions.push({ ruleId, decision: "auto_activated", actor: "autonomous" });
    };
    expect(await runShadow()).toMatchObject({ ran: true, promoted: [] });
    expect(store.status.get("r2")).toBe("shadow");
    expect(w.decisions).toHaveLength(2);
  });
});

describe("what a shadow run scores a rule on", () => {
  const report = (id: string, raw: string) =>
    ({
      id,
      source: `tg:test/${id}`,
      raw: `${raw} Reported by the regional desk after a field demonstration this week.`,
      createdAt: new Date(Date.now() - HOUR).toISOString(),
      status: "queued",
      extraction: { name: "ZALA", aliases: [], specs: [], rfBands: [], operators: [] },
    }) as unknown as Candidate;
  const stopping = (id: string, key: string, word: string) => ({
    ...provenRule(id, key),
    payload: { word },
  });
  const scored = (w: ReturnType<typeof world>) =>
    Object.fromEntries(
      w
        .callsOf("saveShadowMetrics")
        .map(({ args }) => [args[0], args[1] as { evaluated: number; concordant: number }]),
    );

  it("counts a report where the rule takes a wrong name away, and one it cannot change", async () => {
    vi.stubEnv("RULES_AUTOPROMOTE", "off");
    const w = world(
      [stopping("r1", "range", "sparta"), stopping("r2", "speed", "nowhere")],
      [report("a", "ZALA reported SPARTA deployment near the front.")],
    );
    await runShadow();
    expect(scored(w)).toMatchObject({
      r1: { evaluated: 41, hits: 11, concordant: 11, conflicts: 0 },
      r2: { evaluated: 41, hits: 10, concordant: 10, conflicts: 0 },
    });
  });

  it("gives no credit for what a rule activated earlier in the same run already does", async () => {
    const w = world(
      [stopping("r1", "range", "sparta"), stopping("r2", "speed", "sparta")],
      [report("a", "ZALA reported SPARTA deployment near the front.")],
    );
    expect((await runShadow()).promoted[0]).toBe("r1");
    expect(scored(w)).toMatchObject({
      r1: { evaluated: 41, concordant: 11 },
      r2: { evaluated: 41, concordant: 10 },
    });
  });
});

describe("the promotion bar once the lock is held", () => {
  /** What an overlapping run records while this one waits for the lock. */
  const activatedElsewhere = (w: ReturnType<typeof world>, ...ids: string[]) => {
    during.lock = () => {
      during.lock = () => "free";
      for (const ruleId of ids)
        w.decisions.push({ ruleId, decision: "auto_activated", actor: "autonomous" });
      return "free";
    };
  };

  it("refuses a rule when an overlapping run used up the daily cap", async () => {
    const w = world([provenRule("r1", "range")]);
    activatedElsewhere(w, "x", "y");
    expect(await runShadow()).toMatchObject({ ran: true, promoted: [] });
    expect(store.status.get("r1")).toBe("shadow");
    // The page reads the stored reasons.
    expect(w.callsOf("saveShadowMetrics").at(-1)!.args).toEqual([
      "r1",
      expect.objectContaining({ blockers: ["daily cap 2 auto-activations reached"] }),
    ]);
    expect(w.decisions).toHaveLength(2);
    expect(recordAutonomyEvent).not.toHaveBeenCalled();
  });

  it("refuses a second unproven rule in a category an overlapping run just used", async () => {
    // The other run's rule is aimed at the same key, and no longer listed as a shadow rule.
    const w = world([provenRule("r1", "range"), provenRule("theirs", "range")]);
    store.status.set("theirs", "active");
    activatedElsewhere(w, "theirs");
    expect(await runShadow()).toMatchObject({ ran: true, promoted: [] });
    expect(store.status.get("r1")).toBe("shadow");
    expect(w.decisions).toHaveLength(1);
  });

  it("refuses when auto-promotion was switched off during the wait", async () => {
    world([provenRule("r1", "range")]);
    during.lock = () => {
      vi.stubEnv("RULES_AUTOPROMOTE", "off");
      return "free";
    };
    expect(await runShadow()).toMatchObject({ ran: true, promoted: [] });
    expect(store.status.get("r1")).toBe("shadow");
  });

  it("two runs do not each activate a rule of one category when a lock wait times out", async () => {
    const w = world([provenRule("r1", "range"), provenRule("r2", "range")]);
    let asks = 0;
    let bothWait = () => {};
    const waiting = new Promise<void>((done) => (bothWait = done));
    // One run holds the lock for r1; the other times out on r1 and goes on to wait for r2.
    during.lock = () => {
      asks++;
      if (asks === 2) return "busy";
      if (asks === 3) bothWait();
      return "free";
    };
    during.sandbox = async (id) => (id === "r1" ? await waiting : undefined);
    const runs = await Promise.all([runShadow(), runShadow()]);
    expect(asks).toBe(3);
    expect(runs.flatMap((r) => r.promoted)).toEqual(["r1"]);
    expect(store.status.get("r2")).toBe("shadow");
    expect(w.decisions).toHaveLength(1);
  });

  it("does not hold an analyst to the system's cap", async () => {
    const w = world([provenRule("r1", "range")]);
    for (const ruleId of ["x", "y"])
      w.decisions.push({ ruleId, decision: "auto_activated", actor: "autonomous" });
    expect(await activateRule("r1")).toMatchObject({ ok: true });
    expect(store.status.get("r1")).toBe("active");
  });
});

describe("the statuses a rule may be activated from", () => {
  const all = [
    "candidate",
    "evaluating",
    "candidate_passed",
    "shadow",
    "active",
    "rejected",
    "quarantined",
    "superseded",
  ];
  const activatedFrom = async (actor: "analyst" | "autonomous") => {
    const w = world([]);
    const moved: string[] = [];
    for (const status of all) {
      store.status.set(status, status);
      const res = await activateRule(
        status,
        actor === "analyst" ? { actor } : { actor, blockers: async () => [] },
      );
      if (res.ok) moved.push(status);
      else expect(res.reason).toMatch(/no longer waiting for activation/);
    }
    expect(w.decisions.map((d) => d.ruleId)).toEqual(moved);
    return moved;
  };

  it("an analyst activates a rule that passed the sandbox or is in shadow", async () => {
    expect(await activatedFrom("analyst")).toEqual(["candidate_passed", "shadow"]);
  });

  it("the system activates only from shadow", async () => {
    expect(await activatedFrom("autonomous")).toEqual(["shadow"]);
  });
});
