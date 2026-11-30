import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";

const { getProfile, updateProfile } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  retry: { maximumAttempts: 3 },
});

export const getProfileWorkflow = async (input: SealedRef) => toWorkflowResult(await getProfile(input));
export const updateProfileWorkflow = async (input: SealedRef) => toWorkflowResult(await updateProfile(input));
