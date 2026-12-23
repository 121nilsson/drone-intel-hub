import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { day } from "@/entities/analytics/charts";

// Opt-in, synthetic loopback database only. Never accept a configured application URL.
it.skipIf(process.env["TEST_ANALYTICS_FIXTURE"] !== "yes")(
  "runs every chart against the isolated analytics fixture",
  async () => {
    const url = "postgres://postgres:synthetic_local_only@127.0.0.1:56046/analytics_fixture";
    process.env["DATABASE_URL"] = url;
    const sql = postgres(url);
    try {
      const { runMigrations } = await import("@/shared/infra/postgres/migrate.server");
      expect((await runMigrations()).ran).toBe(true);
      await sql.unsafe(readFileSync("migrations/046_analytics.sql", "utf8")).simple();
      await sql`insert into dispatches(id,source_id,status,created_at,data)
 select 'web:https://example.invalid/fixture/'||i,'fixture-'||(i%5),s,t,jsonb_build_object('id','web:https://example.invalid/fixture/'||i,'sourceName','Fixture '||(i%5),'sourceId','fixture-'||(i%5),'status',s,'text','Private article example '||repeat('x',i%800),'createdAt',t,'publishedAt',t-interval '17 minutes','processedAt',t+interval '2 minutes','attempts',i%4,'pipelineVersion','v'||(i%3))
 from (select i, (array['processed','pending','processed','failed','duplicate','irrelevant','processed'])[1+i%7] s,now()-interval '1 hour'*(i+i%17) t from generate_series(1,1200) i) a on conflict do nothing`;
      const { serverServices } = await import("@/shared/infra/server-services.server");
      const repo = serverServices().analytics!;
      const { analyticsReport } = await import("@/shared/infra/analytics/report.server");
      const { sampleAnalytics } = await import("@/shared/infra/analytics/sampler.server");
      const usage = serverServices().aiUsage;
      const requestKey = randomUUID();
      const account = "fixture-" + requestKey;
      const proposed = {
        provider: "test",
        account,
        model: "demo",
        purpose: "extraction_tier1",
        id: randomUUID(),
        sentAt: new Date().toISOString(),
        requestKey,
        sendOrder: 0,
        tier: null,
        band: ">15k",
        kind: "first",
        inputFactor: 1,
        outputFactor: 1,
        inputSource: "default",
        outputSource: "default",
        callerFunded: false,
      } as const;
      const policy = {
        provider: "test",
        account,
        weekly: { input: 100000, output: 100000 },
        daily: { input: null, output: null },
        resetMinute: 0,
        reservePercent: 0,
        dailyOutput: null,
        unlabelledPercent: 10,
      };
      await usage.budget!.preview!(policy);
      expect(await sql`select account from ai_budget_state where account=${account}`).toHaveLength(
        0,
      );
      const admitted = await usage.budget!.admit(policy, proposed, 500);
      if (!admitted.allowed) throw Error("Unexpected admission block");
      // A call without a purpose reserves 2,500 tokens: over a tenth of the day, within all of it.
      const unlabelled = () => ({
        ...proposed,
        id: randomUUID(),
        requestKey: randomUUID(),
        purpose: "unlabelled",
      });
      const admitUnlabelled = (unlabelledPercent: number) =>
        usage.budget!.admit({ ...policy, unlabelledPercent }, unlabelled(), 500);
      expect(await admitUnlabelled(10)).toMatchObject({ allowed: false, direction: "output" });
      // A loop is refused at its share of the day (probes 2 %), extraction's own still has room.
      const labelled = (purpose: string, over = {}) =>
        usage.budget!.admit({ ...policy, ...over }, { ...unlabelled(), purpose }, 500);
      expect(await labelled("probe")).toMatchObject({
        allowed: false,
        scope: "loop",
        direction: "output",
      });
      // The fixed most of a day acts at once on a day already paced, and outranks the share.
      expect(await labelled("extraction_tier1", { dailyOutput: 2600 })).toMatchObject({
        allowed: false,
        scope: "account",
      });
      expect(await usage.budget!.outputToday({ ...policy, dailyOutput: 2600 })).toMatchObject({
        allowance: 2600,
        used: { extraction_tier1: 2500 },
        reserve: { extraction_tier1: 2500 },
      });
      expect((await usage.budget!.outputToday(policy)).allowance).toBeGreaterThan(2600);
      // Two at once share the account's lock, so only one fits.
      const both = await Promise.all([admitUnlabelled(30), admitUnlabelled(30)]);
      expect(both.filter((r) => r.allowed)).toHaveLength(1);
      const readAttempt = async () =>
        (
          await repo.sends({
            section: 6,
            start: Date.now() - day,
            end: Date.now() + day,
            resolution: "day",
            filter: "",
            metric: "",
          })
        ).find((s) => s.key === requestKey);
      expect(await readAttempt()).toMatchObject({ outcome: "pending", ordinal: 0 });
      await usage.recordAttempt!({
        ...proposed,
        sentAt: admitted.sentAt,
        durationMs: 300,
        input: 50,
        output: 60,
        reportedModel: null,
        outcome: "success",
      });
      expect(await readAttempt()).toMatchObject({ outcome: "success", ordinal: 0, weighted: 110 });
      const end = Date.now();
      await sampleAnalytics(new Date(end - 100));
      expect(await repo.save(end - 100, { test: 1 }, {})).toBe(false);
      for (let section = 0; section <= 10; section++) {
        const report = await analyticsReport({
          section,
          start: end - 30 * day,
          end,
          filter: "",
          resolution: "day",
          metric: "",
        });
        if (!section) expect(report.charts.map((c) => c.id)).toEqual([0, 2, 25, 66]);
        if (section)
          expect(report.charts.map((c) => c.id)).toEqual(
            Array.from({ length: 8 }, (_, i) => section * 8 - 7 + i),
          );
        expect(JSON.stringify(report)).not.toMatch(/example\.invalid|Private article/);
      }
    } finally {
      await sql.end();
    }
  },
  90000,
);
