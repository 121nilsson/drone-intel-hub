import { createServerFn } from "@tanstack/react-start";
import type { VariantSupport } from "@/shared/contracts/variant-support";

/** The Families page: how far each suggested variant has come. Null without a database. Read-only. */
export const fetchVariantSupport = createServerFn({ method: "GET" }).handler(
  async (): Promise<VariantSupport[] | null> => {
    const { variantSupport } = await import("./variant-support.server");
    return await variantSupport();
  },
);
