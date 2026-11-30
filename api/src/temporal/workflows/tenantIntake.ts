import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";
import { startKycChildren } from "./kycChildren.js";

const { validateIntakeLinkForSubmission, finalizeIntakeSubmission } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  retry: { maximumAttempts: 3 },
});

export const validateIntakeLinkForSubmissionWorkflow = async (input: SealedRef) => toWorkflowResult(await validateIntakeLinkForSubmission(input));

// The activity seals only { ok } as the response; internal ids (tenantId,
// per-file storage paths) never reach the anonymous caller or this history.
export const finalizeIntakeSubmissionWorkflow = async (input: SealedRef) => {
  const out = await finalizeIntakeSubmission(input);
  await startKycChildren(out.kyc);
  return toWorkflowResult(out);
};
