import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { ApplicationFailure } from "@temporalio/common";
import { db, pool, schema } from "../../db/index.js";
import { hashPassword, verifyPassword } from "../../auth/password.js";
import { generateRefreshSecret, parseRefreshToken, REFRESH_TOKEN_TTL_MS, signAccessToken } from "../../auth/jwt.js";
import { sendMail } from "../../lib/mailer.js";
import { buildPasswordResetEmail } from "../../lib/emails/passwordReset.js";
import { purgeExpiredSealed } from "../vault.js";
import { notifyNewUser } from "../../lib/newUserAlert.js";
import { activeRefCode, clearNetworkHashes, signupReferralColumns } from "../../lib/referrals/index.js";

async function issueSession(userId: string, role: "owner" | "tenant") {
  const accessToken = signAccessToken({ sub: userId, role });
  const secret = generateRefreshSecret();
  const refreshTokenHash = await hashPassword(secret);
  const [session] = await db
    .insert(schema.sessions)
    .values({
      userId,
      refreshTokenHash,
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
    })
    .returning({ id: schema.sessions.id });
  return { accessToken, refreshToken: `${session.id}.${secret}` };
}

async function findValidSession(refreshToken: string) {
  const parsed = parseRefreshToken(refreshToken);
  if (!parsed) return null;
  const [session] = await db.select().from(schema.sessions).where(eq(schema.sessions.id, parsed.sessionId));
  if (!session || session.expiresAt < new Date()) return null;
  if (!(await verifyPassword(parsed.secret, session.refreshTokenHash))) return null;
  return session;
}

// Atomic signup: users + profiles (+ tenant_profiles if role=tenant) in one
// transaction. The old Supabase app created these rows client-side, after
// auth.signUp() returned — non-atomically, which could leave an auth
// identity with no profile row if the client crashed mid-flow. Fixed here;
// kept as a raw pg transaction (bypassing Drizzle) exactly as before the
// migration into Temporal.
//
// Referral fields (lib/referrals): `ref` is the ambassador code from the link,
// checked with the central counter here (fails open); deviceHash/netHash were
// already keyed-hashed by the route, so no raw device id or address reaches
// Temporal. The code is stored on the row once and never changed later.
export async function signupActivity(input: {
  email: string;
  password: string;
  role: "owner" | "tenant";
  ref?: string | null;
  deviceHash?: string | null;
  netHash?: string | null;
}) {
  const [existing] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, input.email));
  if (existing) throw ApplicationFailure.create({ type: "email_in_use", nonRetryable: true });

  const passwordHash = await hashPassword(input.password);
  const refCode = input.ref ? await activeRefCode(input.ref) : null;

  const client = await pool.connect();
  let userId: string;
  try {
    await client.query("BEGIN");
    const ref = await signupReferralColumns(client, {
      refCode,
      deviceHash: input.deviceHash ?? null,
      netHash: input.netHash ?? null,
    });
    const userResult = await client.query<{ id: string }>(
      `insert into users (email, password_hash, ref_code, device_hash, ref_net_hash, ref_flag_reason)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [input.email, passwordHash, ref.refCode, ref.deviceHash, ref.refNetHash, ref.refFlagReason],
    );
    userId = userResult.rows[0].id;

    await client.query("insert into profiles (id, role) values ($1, $2)", [userId, input.role]);

    if (input.role === "tenant") {
      await client.query("insert into tenant_profiles (user_id, full_name) values ($1, $2)", [userId, ""]);
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  // After COMMIT, so only a real new row alerts; fire-and-forget, so a mailer
  // problem can't fail the signup or trigger a Temporal retry. See lib/newUserAlert.ts.
  notifyNewUser({ email: input.email, userId, role: input.role }, (msg) => console.log(`newUserAlert[${userId}]: ${msg}`));

  const session = await issueSession(userId, input.role);
  return { ...session, user: { id: userId, email: input.email, role: input.role } };
}

export async function loginActivity(input: { email: string; password: string }) {
  const [user] = await db.select().from(schema.users).where(eq(schema.users.email, input.email));
  if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
    throw ApplicationFailure.create({ type: "invalid_credentials", nonRetryable: true });
  }
  const [profile] = await db.select({ role: schema.profiles.role }).from(schema.profiles).where(eq(schema.profiles.id, user.id));
  const role = (profile?.role ?? "owner") as "owner" | "tenant";

  const session = await issueSession(user.id, role);
  return { ...session, user: { id: user.id, email: user.email, role } };
}

export async function refreshActivity(input: { refreshToken: string }) {
  const matched = await findValidSession(input.refreshToken);
  if (!matched) throw ApplicationFailure.create({ type: "invalid_refresh_token", nonRetryable: true });

  // Rotate: delete the used session, issue a fresh one.
  await db.delete(schema.sessions).where(eq(schema.sessions.id, matched.id));

  const [profile] = await db.select({ role: schema.profiles.role }).from(schema.profiles).where(eq(schema.profiles.id, matched.userId));
  const role = (profile?.role ?? "owner") as "owner" | "tenant";
  return issueSession(matched.userId, role);
}

export async function logoutActivity(input: { refreshToken: string }) {
  const matched = await findValidSession(input.refreshToken);
  if (matched) {
    await db.delete(schema.sessions).where(eq(schema.sessions.id, matched.id));
  }
}

// Hard-delete refresh-token rows whose expiry has passed. Nothing else ever
// removed them: issueSession() inserts one per signup/login with a 30-day TTL,
// and only refresh rotation or an explicit logout deletes one — so a session
// that ends any other way (browser closed, cookies cleared, app reinstalled,
// second device) leaves its row behind for the full TTL and then forever.
// /metrics only ever counted `expires_at > now()`, which hid that growth rather
// than stopping it.
//
// Uses the database clock (now()), not the process clock, to match the
// /metrics predicate exactly — a container with a skewed clock must not
// disagree with the dashboard about which rows are live.
export async function purgeExpiredSessionsActivity() {
  const result = await db.execute(sql`delete from sessions where expires_at < now()`);
  const deleted = result.rowCount ?? 0;
  console.log(`purgeExpiredSessions: deleted ${deleted} expired session row(s)`);
  // Same daily housekeeping run: sealed Temporal payloads an api crash left
  // behind (normally the api deletes them as each request finishes).
  const sealedDeleted = await purgeExpiredSealed();
  if (sealedDeleted) console.log(`purgeExpiredSessions: deleted ${sealedDeleted} expired sealed payload row(s)`);
  // And referral network hashes older than 48 h (they only serve a 24 h check).
  const netHashesCleared = await clearNetworkHashes();
  if (netHashesCleared) console.log(`purgeExpiredSessions: cleared ${netHashesCleared} referral network hash(es)`);
  return { deleted, sealedDeleted, netHashesCleared };
}

const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Both reset activities answer the same way whether or not the account exists.
// A "no such email" here would be an account enumeration oracle on an
// unauthenticated endpoint — and this app's user list is NRI landlords, which
// is exactly the population a scammer would want enumerated.
//
// Email matching is a plain eq() on the stored address, deliberately matching
// loginActivity rather than lower-casing. Signup stores whatever case the user
// typed, so lower-casing here would fail to find accounts that can log in
// perfectly well — the reset path must cover exactly the set of accounts the
// login path does, no more and no less.
export async function requestPasswordResetActivity(input: { email: string }) {
  const [user] = await db
    .select({ id: schema.users.id, email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.email, input.email));

  if (user) {
    // Invalidate any outstanding token first, so asking twice doesn't leave two
    // live links — the newest email is the only one that works.
    await db.delete(schema.passwordResetTokens).where(eq(schema.passwordResetTokens.userId, user.id));

    const secret = randomBytes(32).toString("base64url");
    const [row] = await db
      .insert(schema.passwordResetTokens)
      .values({
        userId: user.id,
        tokenHash: await hashPassword(secret),
        expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
      })
      .returning({ id: schema.passwordResetTokens.id });

    await sendMail(
      [buildPasswordResetEmail(user.email, `${row.id}.${secret}`, RESET_TOKEN_TTL_MS / 60_000)],
      (msg) => console.log(`requestPasswordReset[${user.id}]: ${msg}`),
    );
  }

  // Returns nothing either way — including when the mailer is unconfigured.
  // Whether an email went out is not something an unauthenticated caller may
  // learn, so it must not reach the response.
}

export async function resetPasswordActivity(input: { token: string; password: string }) {
  const [id, secret] = input.token.split(".");
  const invalid = () => ApplicationFailure.create({ type: "invalid_or_expired_token", nonRetryable: true });
  if (!id || !secret || !UUID_RE.test(id)) throw invalid();

  const [row] = await db
    .select()
    .from(schema.passwordResetTokens)
    .where(eq(schema.passwordResetTokens.id, id));

  if (
    !row ||
    row.usedAt !== null ||
    row.expiresAt.getTime() < Date.now() ||
    !(await verifyPassword(secret, row.tokenHash))
  ) {
    throw invalid();
  }

  await db
    .update(schema.users)
    .set({ passwordHash: await hashPassword(input.password) })
    .where(eq(schema.users.id, row.userId));

  // Single-use: burn the token before returning, so a forwarded email or a link
  // left in browser history can't reset the password a second time.
  await db
    .update(schema.passwordResetTokens)
    .set({ usedAt: new Date() })
    .where(eq(schema.passwordResetTokens.id, row.id));

  // Every existing session dies with the old password. If the reset was the
  // real owner recovering a compromised account, this is what actually evicts
  // whoever was in it.
  await db.delete(schema.sessions).where(eq(schema.sessions.userId, row.userId));
}

export async function getMeActivity(input: { userId: string; userRole: "owner" | "tenant" }) {
  const [user] = await db
    .select({ id: schema.users.id, email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, input.userId));
  if (!user) throw ApplicationFailure.create({ type: "not_found", nonRetryable: true });
  return { ...user, role: input.userRole };
}
