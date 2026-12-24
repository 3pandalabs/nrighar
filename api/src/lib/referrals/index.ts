// Ambassador referrals: the database side. Rules are pure in ./policy.ts.
//
// Never grants a user anything: these columns only feed the per-code
// aggregate in GET /metrics, which the admin site uses to pay ambassadors.
import { createHmac } from "node:crypto";
import type { PoolClient } from "pg";
import { and, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { users } from "../../db/schema.js";
import { env } from "../../env.js";
import {
  ACTIVATION_DAYS,
  BURST_HOURS,
  cleanRefCode,
  looksLikeRealProperty,
  networkPrefix,
  REF_CHECK_TIMEOUT_MS,
  shouldTag,
  signupFlag,
  type FlagReason,
} from "./policy.js";

const REF_COUNTER_URL = (process.env.REF_COUNTER_URL || "https://counts.3pandalabs.com").replace(/\/+$/, "");

/** Keyed one-way hash, so the database never holds a raw device id or network. */
function keyedHash(kind: string, value: string): string {
  return createHmac("sha256", env.JWT_SECRET).update(`ref-${kind}|${value}`).digest("hex").slice(0, 32);
}

const DEVICE_ID = /^[A-Za-z0-9_-]{16,64}$/;

/** HMAC of the browser's random device id, or null for a missing / odd one. */
export function hashDevice(deviceId: unknown): string | null {
  return typeof deviceId === "string" && DEVICE_ID.test(deviceId) ? keyedHash("device", deviceId) : null;
}

/** HMAC of the IPv4 /24 or IPv6 /48 an address belongs to. */
export function hashNetwork(ip: string | null | undefined): string | null {
  const net = networkPrefix(ip);
  return net ? keyedHash("net", net) : null;
}

/**
 * The code to tag a sign-up with, or null. Asks the central counter, but fails
 * open: only a clear {active:false} drops the code, so a counter outage never
 * costs an ambassador a sign-up.
 */
export async function activeRefCode(raw: unknown, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  const code = cleanRefCode(raw);
  if (!code) return null;
  try {
    const res = await fetchImpl(`${REF_COUNTER_URL}/ref/check?app=nrighar&code=${code}`, {
      signal: AbortSignal.timeout(REF_CHECK_TIMEOUT_MS),
    });
    if (!res.ok) return code;
    const body = (await res.json()) as { active?: unknown };
    return shouldTag(typeof body?.active === "boolean" ? { active: body.active } : "error") ? code : null;
  } catch {
    return code;
  }
}

export type SignupReferral = {
  refCode: string | null;
  deviceHash: string | null;
  refNetHash: string | null;
  refFlagReason: FlagReason | null;
};

/**
 * Columns for a new user row. Call inside the sign-up transaction, before the
 * insert: the advisory lock makes parallel sign-ups for one code count each
 * other. Device hash is kept for every sign-up (a later referred account on
 * the same device is then caught); the network hash only for referred ones.
 */
export async function signupReferralColumns(
  client: PoolClient,
  o: { refCode: string | null; deviceHash: string | null; netHash: string | null },
): Promise<SignupReferral> {
  if (!o.refCode) return { refCode: null, deviceHash: o.deviceHash, refNetHash: null, refFlagReason: null };
  await client.query("select pg_advisory_xact_lock(hashtext($1))", [`ref:${o.refCode}`]);
  let knownDevice = false;
  if (o.deviceHash) {
    const r = await client.query("select 1 from users where device_hash = $1 limit 1", [o.deviceHash]);
    knownDevice = (r.rowCount ?? 0) > 0;
  }
  let earlierFromNetwork = 0;
  if (o.netHash) {
    const r = await client.query<{ n: number }>(
      `select count(*)::int as n from users
        where ref_code = $1 and ref_net_hash = $2 and created_at > now() - make_interval(hours => $3)`,
      [o.refCode, o.netHash, BURST_HOURS],
    );
    earlierFromNetwork = r.rows[0]?.n ?? 0;
  }
  return {
    refCode: o.refCode,
    deviceHash: o.deviceHash,
    refNetHash: o.netHash,
    refFlagReason: signupFlag({ knownDevice, earlierFromNetwork }),
  };
}

/**
 * After a property is added. Real data: activated_at, set once. Filler data
 * ("test", "111111") from a referred user who isn't activated yet: flagged
 * no_real_data, so a fake activation never pays out. Never throws: a referral
 * bookkeeping hiccup must not fail (and retry) the property insert.
 */
export async function afterPropertyAdded(
  ownerId: string,
  property: Parameters<typeof looksLikeRealProperty>[0],
): Promise<void> {
  try {
    if (looksLikeRealProperty(property)) {
      await db.update(users).set({ activatedAt: sql`now()` }).where(and(eq(users.id, ownerId), isNull(users.activatedAt)));
    } else {
      await db
        .update(users)
        .set({ refFlagReason: "no_real_data" })
        .where(and(eq(users.id, ownerId), isNotNull(users.refCode), isNull(users.activatedAt), isNull(users.refFlagReason)));
    }
  } catch (err) {
    console.log(`referrals: afterPropertyAdded failed: ${String(err)}`);
  }
}

/** The network hash only serves the 24 h burst check: the daily purge clears it after 48 h. */
export async function clearNetworkHashes(now = new Date()): Promise<number> {
  const res = await db
    .update(users)
    .set({ refNetHash: null })
    .where(and(isNotNull(users.refNetHash), lt(users.createdAt, new Date(now.getTime() - 2 * BURST_HOURS * 3_600_000))));
  return res.rowCount ?? 0;
}

export type ReferralRow = { code: string; signups: number; activated: number; qualified: number; flagged: number };

/** Counts per code for GET /metrics. Never anything about one person. Mirrors policy.isQualified. */
export async function referralMetrics(): Promise<ReferralRow[]> {
  const activated = sql`(activated_at is not null and activated_at >= created_at
    and activated_at <= created_at + ${sql.raw(`interval '${ACTIVATION_DAYS} days'`)})`;
  const r = await db.execute<ReferralRow>(sql`
    select ref_code as code,
      count(*)::int as signups,
      (count(*) filter (where ${activated}))::int as activated,
      (count(*) filter (where ${activated} and ref_flag_reason is null))::int as qualified,
      (count(*) filter (where ref_flag_reason is not null))::int as flagged
    from users where ref_code is not null
    group by ref_code order by ref_code`);
  return r.rows.map((x) => ({
    code: String(x.code),
    signups: Number(x.signups),
    activated: Number(x.activated),
    qualified: Number(x.qualified),
    flagged: Number(x.flagged),
  }));
}
