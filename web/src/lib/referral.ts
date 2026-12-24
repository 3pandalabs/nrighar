// Ambassador referral links (?ref=CODE), org program 2026-12-23. Pure helpers,
// no imports, so `npm test` (node --test) can run them directly; the browser
// side is components/RefCapture.tsx and the sign-up side app/login/actions.ts.
//
// - The FIRST code seen is kept for 30 days in one first-party cookie on
//   nrighar.3pandalabs.com, so the sign-up Server Action can read it.
// - One anonymous click is counted on the org's own counter
//   (counts.3pandalabs.com stores no IP).
// - Google Play links get referrer=ref%3DCODE.
// The person who follows the link never gets a reward (Google Play bans
// incentivised installs). The API re-checks the code; this is only transport.

export const REF_COOKIE = "rv_ref";
export const DEVICE_KEY = "rv-device";
export const REF_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
export const REF_PARENT_HOST = "nrighar.3pandalabs.com";
export const REF_CLICK_URL = "https://counts.3pandalabs.com/ref/click";
export const REF_APP = "nrighar";

/** A code as typed in a link: uppercased, A-Z0-9, 4-20 long; else null. */
export function cleanRefCode(v: unknown): string | null {
  const c = typeof v === "string" ? v.trim().toUpperCase() : "";
  return /^[A-Z0-9]{4,20}$/.test(c) ? c : null;
}

export type StoredRef = { code: string; at: number };

/** The stored code from a cookie value ("CODE.ms"), if still inside 30 days. */
export function parseStoredRef(value: string | null | undefined, now: number): StoredRef | null {
  const m = /^([A-Za-z0-9]{4,20})\.(\d{10,16})$/.exec(value ?? "");
  if (!m) return null;
  const code = cleanRefCode(m[1]);
  const at = Number(m[2]);
  return code && now - at < REF_KEEP_MS && now >= at - 60_000 ? { code, at } : null;
}

/** Reads rv_ref out of a document.cookie string. */
export function refFromCookieHeader(cookieHeader: string, now: number): StoredRef | null {
  const m = new RegExp(`(?:^|;\\s*)${REF_COOKIE}=([^;]*)`).exec(cookieHeader || "");
  return m ? parseStoredRef(decodeURIComponent(m[1]), now) : null;
}

/** First code wins: an existing, unexpired code is kept over a new one. */
export function pickRef(existing: StoredRef | null, fromUrl: string | null, now: number): StoredRef | null {
  if (existing) return existing;
  const code = cleanRefCode(fromUrl);
  return code ? { code, at: now } : null;
}

/** The Set-Cookie string for document.cookie; expires 30 days after the FIRST visit. */
export function refCookieString(ref: StoredRef, now: number, host: string, https: boolean): string {
  const onParent = host === REF_PARENT_HOST || host.endsWith(`.${REF_PARENT_HOST}`);
  const maxAge = Math.max(0, Math.floor((ref.at + REF_KEEP_MS - now) / 1000));
  return (
    `${REF_COOKIE}=${ref.code}.${ref.at}; Max-Age=${maxAge}; Path=/` +
    (onParent ? `; Domain=${REF_PARENT_HOST}` : "") +
    "; SameSite=Lax" +
    (https ? "; Secure" : "")
  );
}

/** A Google Play link carrying the code as its install referrer; other links unchanged. */
export function playLinkWithRef(href: string, code: string): string {
  try {
    const u = new URL(href);
    if (u.hostname !== "play.google.com") return href;
    u.searchParams.set("referrer", `ref=${code}`);
    return u.toString();
  } catch {
    return href;
  }
}

const DEVICE_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** A valid device id as the API accepts it, or null. */
export function cleanDeviceId(v: unknown): string | null {
  return typeof v === "string" && DEVICE_ID_RE.test(v) ? v : null;
}
