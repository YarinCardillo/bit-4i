/**
 * After the public address changes, every request that still reaches the old host (BIT4I_LEGACY_URL) is sent to the
 * same path and query on the new one (BIT4I_PUBLIC_URL). Returns req => location, or undefined to serve it here.
 */
export function movedLocation(legacyUrl, publicUrl) {
  if (!legacyUrl || !publicUrl) return () => undefined;
  const oldHost = new URL(legacyUrl).host.toLowerCase();
  const target = new URL(publicUrl).origin;
  return req => req.headers.host?.toLowerCase() === oldHost ? target + req.url : undefined;
}
