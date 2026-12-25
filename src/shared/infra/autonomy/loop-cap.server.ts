import { WITHDRAWAL_OF, type AutonomyEventKind } from "@/shared/contracts/verification";
import { loopCap, ownEvents, type LoopCap } from "@/shared/infra/autonomy/loop-cap";
import { serverServices } from "@/shared/infra/server-services.server";

/** Events read per cap: far above what the largest ceiling needs (10 steps of 10 survivors). */
const EVENTS_READ = 2000;

/**
 * The cap a loop may apply this run, from its own ledger. `applied` are the kinds it writes when
 * it applies; their withdrawal kinds are read with them so a reversal can be dated. A ledger that
 * cannot be read gives cap 1, the smallest the contract allows, and the run goes on: a loop that
 * cannot see its history does not get to apply more than one thing.
 */
export async function readLoopCap(
  loop: string,
  applied: readonly AutonomyEventKind[],
  max: number,
  now: Date,
): Promise<LoopCap> {
  let result: LoopCap;
  try {
    const withdrawals = Object.entries(WITHDRAWAL_OF)
      .filter(([, of]) => of && applied.includes(of))
      .map(([withdrawal]) => withdrawal);
    const events = await serverServices().ledger.byActions(
      [...applied, ...withdrawals],
      EVENTS_READ,
    );
    result = loopCap(ownEvents(loop, events), now, { max });
  } catch (e) {
    console.error(`[${loop}] could not read the ledger for the cap`, e);
    result = { cap: 1, survived: 0, reversalRate: null, reason: "ledger unreadable" };
  }
  console.log(
    `[${loop}] cap ${result.cap} of ${max} (${result.reason}` +
      `${result.reversalRate === null ? "" : `, reversal rate ${Math.round(result.reversalRate * 100)}%`})`,
  );
  return result;
}
