import { proxyActivities } from "@temporalio/workflow";
import type * as activities from "../activities/index.js";
import { toWorkflowResult, type KycTarget, type SealedActivities, type SealedRef } from "../sealed.js";

// IDs-only (knowledge_base/infra/README.md rule 2). The whole pipeline
// (read file, vision-model extraction, official check, persist) runs inside
// one activity, so the extracted ID-document fields (name, date of birth,
// PAN/passport number, address) are never an activity result in Temporal
// history. The activity returns only { id, status }.
const { verifyKycDocument } = proxyActivities<typeof activities>({
  // Extraction alone can take tens of seconds; the official check follows.
  // Two attempts, as before: retries re-call the model, which costs money.
  // On its last attempt the activity records a "failed" row itself.
  startToCloseTimeout: "3 minutes",
  retry: { maximumAttempts: 2 },
});

// Fallback for the case the activity cannot record its own failure (e.g. it
// timed out on its final attempt).
const { recordKycFailure } = proxyActivities<typeof activities>({
  startToCloseTimeout: "30 seconds",
  retry: { maximumAttempts: 3 },
});

const { getDocumentKycVerification, getTenantDocumentKycVerification } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  retry: { maximumAttempts: 3 },
});

export type KycVerificationWorkflowInput = KycTarget;

// Started as an ABANDON-policy child from documents.ts / tenantProfile.ts /
// tenantIntake.ts right after a kyc-typed document row is created, so the
// upload request itself never waits on a vision-model round trip.
export async function kycVerificationWorkflow(input: KycVerificationWorkflowInput) {
  try {
    return await verifyKycDocument(input);
  } catch {
    return recordKycFailure(input);
  }
}

export const getDocumentKycVerificationWorkflow = async (input: SealedRef) =>
  toWorkflowResult(await getDocumentKycVerification(input));
export const getTenantDocumentKycVerificationWorkflow = async (input: SealedRef) =>
  toWorkflowResult(await getTenantDocumentKycVerification(input));
