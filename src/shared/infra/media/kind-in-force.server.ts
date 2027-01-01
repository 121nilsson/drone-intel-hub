import { eyesOf } from "@/entities/media/junk-filter";
import type { FilterVersionWithWeights } from "@/shared/contracts/people-filter-repo";
import { switchOn } from "@/shared/infra/autonomy/stored-switches.server";
import { serverServices } from "@/shared/infra/server-services.server";

/** The version of the kind check whose answers count now: none while it is off or was stopped. */
export async function kindVersionInForce(): Promise<FilterVersionWithWeights | null> {
  if (!(await switchOn("picture_kind"))) return null;
  const v = await serverServices().kindCheck.acting();
  return v && eyesOf(v.model) ? v : null;
}
