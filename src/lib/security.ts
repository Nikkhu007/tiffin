export const GENERIC_AUTH_ERROR =
  "Unable to complete sign-in with those details. Please check and try again.";

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^\[?::1\]?$/,
  /\.local$/i,
  /\.internal$/i,
];

/**
 * SSRF guard for user-supplied external URLs (e.g. kitchen images).
 * Allows HTTPS only and blocks loopback, private RFC1918, and link-local/metadata hosts.
 */
export function isSafeExternalUrl(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  const host = parsed.hostname;
  if (!host || PRIVATE_HOST_PATTERNS.some((re) => re.test(host))) return false;
  return true;
}

export function formatLocalDate(isoDate: string, locale = "en-IN"): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}
