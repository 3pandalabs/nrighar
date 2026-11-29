import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";

const { presignUploadActivity, presignDownloadActivity } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  retry: { maximumAttempts: 3 },
});

export const presignUploadWorkflow = async (input: SealedRef) => toWorkflowResult(await presignUploadActivity(input));
export const presignDownloadWorkflow = async (input: SealedRef) => toWorkflowResult(await presignDownloadActivity(input));
