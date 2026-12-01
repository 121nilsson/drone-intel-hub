import { z } from "zod";

export const capturePort = 31649;
export const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
export const digest = z.string().regex(/^sha256:[0-9a-f]{64}$/);
export const scenario = z
  .object({
    primary: uuid,
    duplicate: uuid,
    failed: uuid,
    system: uuid,
    otherSystem: uuid,
  })
  .strict()
  .refine((value) => new Set(Object.values(value)).size === 5);

export function stopUnless(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(reason);
}

export function fixtureNames(runId: string) {
  const token = uuid.parse(runId).replaceAll("-", "");
  const project = "phase2e-" + token;
  return { project, database: "phase2e_" + token, host: project + ".test" };
}
