import { startChild } from "@temporalio/workflow";
import type { KycTarget } from "../sealed.js";
import { kycVerificationWorkflow } from "./kyc.js";

// Deliberately not re-exported from index.ts: it is a helper, not a workflow type.
// Same workflow ids as before, so a re-upload can't start a duplicate run.
export async function startKycChildren(targets: KycTarget[] | undefined): Promise<void> {
  for (const t of targets ?? []) {
    const prefix = t.documentSource === "tenant_document" ? "kyc-verify-tenant-document" : "kyc-verify-document";
    await startChild(kycVerificationWorkflow, {
      workflowId: `${prefix}-${t.documentId}`,
      args: [t],
      // Fire-and-forget: ABANDON so the child keeps running (and its result
      // lands in kyc_verifications) after the parent returned the response.
      parentClosePolicy: "ABANDON",
    });
  }
}
