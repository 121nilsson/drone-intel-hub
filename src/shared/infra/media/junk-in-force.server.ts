import { eyesOf } from "@/entities/media/junk-filter";
import type { FilterVersionWithWeights } from "@/shared/contracts/people-filter-repo";
import { switchOn } from "@/shared/infra/autonomy/stored-switches.server";
import { serverServices } from "@/shared/infra/server-services.server";

/** The version of the junk filter whose answers count now: none while it is off or was stopped. */
export async function junkVersionInForce(): Promise<FilterVersionWithWeights | null> {
  if (!(await switchOn("junk_filter"))) return null;
  const v = await serverServices().junkFilter.acting();
  return v && eyesOf(v.model) ? v : null;
}
