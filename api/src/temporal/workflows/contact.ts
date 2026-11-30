import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";

// 15s ceiling for the same reason as the password-reset proxy: runWorkflow.ts
// caps a workflow execution at 20 seconds. maximumAttempts stays at 1 so a
// transient gateway blip can't deliver the same message to support twice.
const { sendContactMessageActivity } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "15 seconds",
  retry: { maximumAttempts: 1 },
});

export const sendContactMessageWorkflow = async (input: SealedRef) => toWorkflowResult(await sendContactMessageActivity(input));
