import { createHash } from "node:crypto";
import { z } from "zod";

export const sha256 = (bytes: string | Uint8Array) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

export const format = (pattern: RegExp) =>
  z.string().refine((value) => pattern.exec(value)?.[0] === value);
export const digest = format(/^sha256:[a-f0-9]{64}$/);
export const uuid = format(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
