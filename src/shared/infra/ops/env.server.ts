/**
 * The operator's heartbeat address (HEARTBEAT_URL): an outside service, such as healthchecks.io,
 * that alerts when the pings stop. Never shown by the app: such an address is its own secret.
 * Only http(s) is a setting; anything else is no setting.
 */
export function heartbeatUrl(): string | undefined {
  const raw = process.env["HEARTBEAT_URL"]?.trim();
  if (!raw) return undefined;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}
