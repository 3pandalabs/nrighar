import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";

const { listProfileShares, createProfileShare, previewProfileShare, claimProfileShare, revokeProfileShare } =
  proxyActivities<SealedActivities>({
    startToCloseTimeout: "10 seconds",
    retry: { maximumAttempts: 3 },
  });

export const listProfileSharesWorkflow = async (input: SealedRef) => toWorkflowResult(await listProfileShares(input));
export const createProfileShareWorkflow = async (input: SealedRef) => toWorkflowResult(await createProfileShare(input));
export const previewProfileShareWorkflow = async (input: SealedRef) => toWorkflowResult(await previewProfileShare(input));
export const claimProfileShareWorkflow = async (input: SealedRef) => toWorkflowResult(await claimProfileShare(input));
export const revokeProfileShareWorkflow = async (input: SealedRef) => toWorkflowResult(await revokeProfileShare(input));
