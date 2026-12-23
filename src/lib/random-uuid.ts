/**
 * `crypto.randomUUID` for pages opened over plain http.
 *
 * Browsers offer it only in a secure context: https, or localhost. A phone that opens the app on
 * the computer's LAN address (http://192.168.x.x:3010) has no such function, so every page that
 * makes an id threw there and worked on the computer itself. `crypto.getRandomValues` is available
 * in both, and gives the same version 4 id.
 *
 * Installed globally on purpose: ids are made in entities, shared code and features alike, and a
 * helper that each of them has to remember to call is a helper one of them will forget.
 */
export function installRandomUuid(target: Crypto = globalThis.crypto): void {
  if (typeof target.randomUUID === "function") return;
  target.randomUUID = () => {
    const bytes = target.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6]! & 0x0f) | 0x40; // version 4
    bytes[8] = (bytes[8]! & 0x3f) | 0x80; // RFC 4122 variant
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
}
