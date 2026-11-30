import { ApplicationFailure } from "@temporalio/common";
import { UNSEALED_ACTIVITIES, isSealedRef, type ActivityEnvelope, type KycTarget } from "./sealed.js";
import { seal, unseal } from "./vault.js";

type AnyActivity = (input?: any) => Promise<unknown>;

// Non-sensitive routing info the three document-creating workflows need to
// start a KYC child (IDs only). Everything else about the row stays sealed.
const KYC_TARGETS: Record<string, (result: any) => KycTarget[]> = {
  createDocument: (row) =>
    row?.docType === "kyc" ? [{ documentSource: "document", documentId: row.id, ownerId: row.ownerId }] : [],
  createTenantDocument: (row) =>
    row?.docType === "kyc" ? [{ documentSource: "tenant_document", documentId: row.id, tenantUserId: row.tenantUserId }] : [],
  finalizeIntakeSubmission: (r) =>
    (r?.documents ?? []).map((d: { id: string }) => ({
      documentSource: "document" as const,
      documentId: d.id,
      ownerId: r.ownerId,
      tenantId: r.tenantId,
    })),
};

// What the api's caller gets back. finalizeIntakeSubmission's result includes
// internal ids (tenantId, storage paths) that the anonymous intake caller has
// never been shown, so only `{ ok }` is sealed for the response.
const RESPONSE: Record<string, (result: any) => unknown> = {
  finalizeIntakeSubmission: (r) => ({ ok: r.ok }),
};

// Failure messages and details are stored in Temporal history too. Activities
// throw ApplicationFailures carrying only a type code, but a pg or network
// error message can echo a value (`invalid input syntax ... "<value>"`).
// Keep the type (errors.ts maps it to the HTTP status) and the retry
// behaviour; drop the message, details and cause.
export function sanitizeFailure(activityName: string, err: unknown): ApplicationFailure {
  if (err instanceof ApplicationFailure) {
    return ApplicationFailure.create({
      type: err.type ?? "Error",
      message: err.type ?? "activity failed",
      nonRetryable: !!err.nonRetryable,
    });
  }
  const name = err instanceof Error ? err.name : "Error";
  const code = (err as { code?: unknown })?.code;
  // Logged on the worker by kind only (README rule 3: no PII in logs).
  console.error(`nrighar-worker: activity ${activityName} failed: ${name}${typeof code === "string" ? ` (${code})` : ""}`);
  // Retryable, like the raw error it replaces.
  return ApplicationFailure.create({ type: name, message: "activity failed", nonRetryable: false });
}

// Wraps every request-serving activity so it takes and returns only a sealed
// reference. Activities in UNSEALED_ACTIVITIES are IDs-only already and are
// registered unchanged.
export function sealActivities<T extends Record<string, unknown>>(acts: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, fn] of Object.entries(acts)) {
    if (typeof fn !== "function") continue;
    if ((UNSEALED_ACTIVITIES as readonly string[]).includes(name)) {
      out[name] = fn;
      continue;
    }
    const activity = fn as AnyActivity;
    out[name] = async (input: unknown): Promise<ActivityEnvelope> => {
      const sealedCall = isSealedRef(input);
      try {
        const args = sealedCall ? await unseal(input) : input;
        const result = await activity(args);
        const kyc = KYC_TARGETS[name]?.(result);
        const response = RESPONSE[name] ? RESPONSE[name](result) : result;
        if (!sealedCall) return { legacy: response, ...(kyc ? { kyc } : {}) };
        const ref = await seal(response);
        return { ...ref, ...(kyc ? { kyc } : {}) };
      } catch (err) {
        throw sanitizeFailure(name, err);
      }
    };
  }
  return out;
}
