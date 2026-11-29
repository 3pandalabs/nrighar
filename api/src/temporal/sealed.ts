// Shapes that cross the Temporal boundary. Imported by workflow code, so this
// module must stay free of Node APIs (types plus one pure helper only).
//
// Rule (knowledge_base/infra/README.md rule 2): workflow and activity inputs
// and results carry IDs and status only. Request and response bodies never
// enter Temporal history. They travel through the encrypted, short-lived
// temporal_payloads table instead (vault.ts), and only that row's id is
// passed here.
import type * as activities from "./activities/index.js";

// Opaque pointer to a sealed temporal_payloads row.
export interface SealedRef {
  sealed: string;
}

// A KYC verification to start after a document row is created. IDs only: the
// activity looks the storage path up itself.
export interface KycTarget {
  documentSource: "document" | "tenant_document";
  documentId: string;
  ownerId?: string;
  tenantId?: string;
  tenantUserId?: string;
}

// What a sealed activity returns: the sealed response, plus (for the three
// document-creating activities) the KYC children the workflow should start.
export interface SealedResult extends SealedRef {
  kyc?: KycTarget[];
}

// Transitional only: a request started by an api still on the old image
// carries its raw body. The worker answers it the old way so the two
// containers can be deployed one after the other (worker first) without an
// outage. Remove once both images are on this version.
export interface LegacyResult {
  legacy: unknown;
  kyc?: KycTarget[];
}

export type ActivityEnvelope = SealedResult | LegacyResult;

// Activities that are already IDs-only and are therefore not sealed.
export const UNSEALED_ACTIVITIES = ["ping", "purgeExpiredSessionsActivity", "verifyKycDocument", "recordKycFailure"] as const;
type Unsealed = (typeof UNSEALED_ACTIVITIES)[number];

// The activity interface as workflows see it once the worker has wrapped the
// request-serving activities (see sealActivities.ts).
export type SealedActivities = {
  [K in Exclude<keyof typeof activities, Unsealed>]: (input: SealedRef) => Promise<ActivityEnvelope>;
};

export function isSealedRef(v: unknown): v is SealedRef {
  return typeof v === "object" && v !== null && typeof (v as SealedRef).sealed === "string";
}

// What a workflow returns to the api: just the sealed ref (or, for a legacy
// caller, the raw value it expects). The KYC targets stay inside the workflow.
export function toWorkflowResult(out: ActivityEnvelope): SealedRef | unknown {
  return "legacy" in out ? out.legacy : { sealed: out.sealed };
}
