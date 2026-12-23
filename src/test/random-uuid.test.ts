import { afterEach, describe, expect, it, vi } from "vitest";
import { installRandomUuid } from "@/lib/random-uuid";
import { getRouter } from "@/router";

/** What a browser offers on http://<LAN address>: random bytes, but no `randomUUID`. */
const insecureCrypto = (fill?: number) =>
  ({
    getRandomValues: (a: Uint8Array<ArrayBuffer>) =>
      fill === undefined ? globalThis.crypto.getRandomValues(a) : a.fill(fill),
  }) as unknown as Crypto;

describe("ids on a page opened over plain http", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("are available once the router exists, which is before any page renders", () => {
    vi.stubGlobal("crypto", insecureCrypto(0x00));
    getRouter();
    expect(crypto.randomUUID()).toBe("00000000-0000-4000-8000-000000000000");
  });

  it("makes distinct version 4 ids where the browser has no randomUUID", () => {
    const c = insecureCrypto();
    installRandomUuid(c);
    const ids = Array.from({ length: 500 }, () => c.randomUUID());
    for (const id of ids)
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("sets the version and variant bits whatever the random bytes are", () => {
    const low = insecureCrypto(0x00);
    const high = insecureCrypto(0xff);
    installRandomUuid(low);
    installRandomUuid(high);
    expect(low.randomUUID()).toBe("00000000-0000-4000-8000-000000000000");
    expect(high.randomUUID()).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
  });

  it("leaves the browser's own function alone", () => {
    const own = () => "00000000-0000-4000-8000-000000000001" as const;
    const c = { ...insecureCrypto(), randomUUID: own } as Crypto;
    installRandomUuid(c);
    expect(c.randomUUID).toBe(own);
  });
});
