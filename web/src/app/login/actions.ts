"use server";

import { cookies } from "next/headers";
import { REF_COOKIE, cleanDeviceId, parseStoredRef } from "@/lib/referral";
import { apiFetch, apiLogin, apiRequestPasswordReset, apiResetPassword, apiSignup, ApiError } from "@/lib/api/client";

type Result = { ok: true; role: "owner" | "tenant" } | { ok: false; error: string };
type VoidResult = { ok: true } | { ok: false; error: string };

export async function signUp(
  email: string,
  password: string,
  role: "owner" | "tenant",
  deviceId?: string,
): Promise<Result> {
  try {
    // Ambassador referral (lib/referral.ts): the first ?ref= code this browser
    // saw in the last 30 days, plus its random device id. The API checks both
    // and tags the account once; a bad value is just dropped.
    const ref = parseStoredRef((await cookies()).get(REF_COOKIE)?.value, Date.now())?.code;
    const user = await apiSignup(email, password, role, { ref, deviceId: cleanDeviceId(deviceId) ?? undefined });
    if (role === "tenant") {
      // Backfill the email onto tenant_profile immediately, matching the old
      // app's post-signup upsert — full profile completion happens on /tenant.
      await apiFetch("/tenant-profile", { method: "PATCH", body: JSON.stringify({ email }) });
    }
    return { ok: true, role: user.role };
  } catch (e) {
    return { ok: false, error: e instanceof ApiError ? e.code : "unknown_error" };
  }
}

export async function signIn(email: string, password: string): Promise<Result> {
  try {
    const user = await apiLogin(email, password);
    return { ok: true, role: user.role };
  } catch (e) {
    return { ok: false, error: e instanceof ApiError ? e.code : "unknown_error" };
  }
}

// The API answers 204 whether or not the address has an account, and this
// passes that through unchanged. Do not add a "no account with that email"
// branch to the UI — it would reintroduce the account-enumeration oracle the
// API deliberately avoids.
export async function requestPasswordReset(email: string): Promise<VoidResult> {
  try {
    await apiRequestPasswordReset(email);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof ApiError ? e.code : "unknown_error" };
  }
}

export async function resetPassword(token: string, password: string): Promise<VoidResult> {
  try {
    await apiResetPassword(token, password);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof ApiError ? e.code : "unknown_error" };
  }
}
