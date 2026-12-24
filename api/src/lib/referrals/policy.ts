// Ambassador referrals: the pure rules (tested in policy.test.ts). The
// database side is ./index.ts.
//
// Ambassadors are paid by 3PandaLabs (admin site, Ambassadors tab) for each
// QUALIFIED user who signed up with their code. The person who signs up never
// gets anything (Google Play bans incentivised installs), so nothing here may
// ever grant a user a reward, credit or feature.
//
// Qualified = signed up with a code (users.ref_code, set once at sign-up),
// added a property with real data within ACTIVATION_DAYS of sign-up
// (users.activated_at), and not flagged (users.ref_flag_reason).

const DAY_MS = 24 * 60 * 60 * 1000;

/** A property must be added within this many days of sign-up. */
export const ACTIVATION_DAYS = 30;
/** More than this many referred sign-ups for one code from one network... */
export const BURST_MAX = 10;
/** ...within this many hours: the extras are flagged. */
export const BURST_HOURS = 24;
/** How long the API waits for the counter's /ref/check before tagging anyway. */
export const REF_CHECK_TIMEOUT_MS = 1500;

export type FlagReason = "same_device" | "ip_burst" | "no_real_data";

/** A code as typed in a link: uppercased, A-Z0-9, 4-20 long; else null. */
export function cleanRefCode(v: unknown): string | null {
  const c = typeof v === "string" ? v.trim().toUpperCase() : "";
  return /^[A-Z0-9]{4,20}$/.test(c) ? c : null;
}

/** The counter's /ref/check answer: tag unless it clearly says inactive. */
export function shouldTag(check: { active: boolean } | "error"): boolean {
  return check === "error" ? true : check.active;
}

/**
 * Flags decided at sign-up. Same device wins: any earlier account carries the
 * same device-id hash. Otherwise the sign-up is an IP-burst extra when
 * BURST_MAX or more referred sign-ups for the same code came from the same
 * network in the last BURST_HOURS (the first BURST_MAX pass).
 */
export function signupFlag(o: { knownDevice: boolean; earlierFromNetwork: number }): FlagReason | null {
  if (o.knownDevice) return "same_device";
  return o.earlierFromNetwork >= BURST_MAX ? "ip_burst" : null;
}

/** The IPv4 /24 or IPv6 /48 an address belongs to, or null. Only its hash is stored. */
export function networkPrefix(ip: string | null | undefined): string | null {
  const a = (ip ?? "").trim().toLowerCase().replace(/^::ffff:(?=\d+\.)/, "");
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
  if (v4) return v4.slice(1).every((p) => Number(p) <= 255) ? `${v4[1]}.${v4[2]}.${v4[3]}.0/24` : null;
  if (!/^[0-9a-f:]+$/.test(a) || !a.includes(":")) return null;
  const [head = "", tail, extra] = a.split("::");
  if (extra !== undefined) return null;
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const gap = 8 - h.length - t.length;
  if (tail === undefined ? gap !== 0 : gap < 1) return null;
  const g = [...h, ...Array<string>(gap).fill("0"), ...t];
  if (!g.every((x) => /^[0-9a-f]{1,4}$/.test(x))) return null;
  return `${g.slice(0, 3).map((x) => parseInt(x, 16).toString(16)).join(":")}::/48`;
}

// Placeholder words people type to get past a form ("test", "asdf", "xyz123").
const JUNK = /^(test|testing|asdf|qwerty|dummy|fake|sample|none|null|nil|na|abc|xyz|xxx|demo|temp|aaa|home|house|property)+\d*$/;

function junkText(v: string | undefined | null, minLen: number): boolean {
  const s = (v ?? "").trim().toLowerCase();
  if (s.length < minLen) return true;
  if (!/[a-z]/.test(s)) return true; // must contain a letter
  const letters = s.replace(/[^a-z0-9]/g, "");
  if (new Set(letters).size < 3) return true; // "aaaa", "abab"
  return JUNK.test(letters);
}

/**
 * Whether a property looks like a real one rather than filler typed to fake an
 * activation: an Indian PIN code (6 digits, not starting with 0), and a street
 * address, city and state that aren't placeholders. Deliberately loose: it
 * only has to catch "test / asdf / 111111", not judge real addresses.
 */
export function looksLikeRealProperty(p: { addressLine1?: string | null; city?: string | null; state?: string | null; pincode?: string | null }): boolean {
  const pin = (p.pincode ?? "").replace(/\s/g, "");
  if (!/^[1-9]\d{5}$/.test(pin) || new Set(pin).size < 2) return false;
  if (junkText(p.addressLine1, 5)) return false;
  // City and state names can be short ("Goa") but are letters, never placeholders.
  for (const v of [p.city, p.state]) {
    const s = (v ?? "").trim().toLowerCase();
    if (s.length < 2 || !/^[a-z .'-]+$/.test(s) || JUNK.test(s.replace(/[^a-z]/g, "")) || new Set(s.replace(/[^a-z]/g, "")).size < 2) return false;
  }
  return true;
}

/** Activated in time: at or after sign-up and within ACTIVATION_DAYS. */
export function activatedInTime(createdAt: Date, activatedAt: Date | null): boolean {
  if (!activatedAt) return false;
  const ms = activatedAt.getTime() - createdAt.getTime();
  return ms >= 0 && ms <= ACTIVATION_DAYS * DAY_MS;
}

/** The rule the /metrics SQL implements (lib/referrals referralMetrics). */
export function isQualified(u: { refCode: string | null; createdAt: Date; activatedAt: Date | null; refFlagReason: string | null }): boolean {
  return !!u.refCode && !u.refFlagReason && activatedInTime(u.createdAt, u.activatedAt);
}
