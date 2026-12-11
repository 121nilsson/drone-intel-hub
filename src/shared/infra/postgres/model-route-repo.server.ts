import type { JSONValue } from "postgres";
import type { ModelRoute, ModelRouteRepo, RouteTier } from "@/shared/contracts/model-route-repo";
import { sanitizeJson } from "@/shared/infra/json-sanitize";
import { db } from "@/shared/infra/postgres/db.server";

interface Row {
  tier: RouteTier;
  provider: string;
  model: string;
  applied_at: Date;
  basis: ModelRoute["basis"];
  previous: ModelRoute["previous"];
}

/** PostgreSQL adapter for ModelRouteRepo (migrations/035). */
export function createPostgresModelRouteRepo(): ModelRouteRepo {
  return {
    async all() {
      const rows = await db()<Row[]>`
        select tier, provider, model, applied_at, basis, previous from model_routes order by tier`;
      return rows.map((r) => ({
        tier: r.tier,
        provider: r.provider,
        model: r.model,
        appliedAt: new Date(r.applied_at).toISOString(),
        basis: r.basis,
        previous: r.previous ?? null,
      }));
    },

    async put(route) {
      const json = (v: unknown) => db().json(sanitizeJson((v ?? null) as JSONValue));
      await db()`insert into model_routes (tier, provider, model, applied_at, basis, previous)
        values (${route.tier}, ${route.provider}, ${route.model}, ${route.appliedAt},
                ${json(route.basis)}, ${json(route.previous)})
        on conflict (tier) do update
          set provider = excluded.provider, model = excluded.model,
              applied_at = excluded.applied_at, basis = excluded.basis,
              previous = excluded.previous`;
    },

    async remove(tier) {
      await db()`delete from model_routes where tier = ${tier}`;
    },
  };
}
