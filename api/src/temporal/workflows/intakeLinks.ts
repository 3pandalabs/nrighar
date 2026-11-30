import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";

const { listIntakeLinks, createIntakeLink, getIntakeLink, acceptIntakeLink, deleteIntakeLink } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  retry: { maximumAttempts: 3 },
});

export const listIntakeLinksWorkflow = async (input: SealedRef) => toWorkflowResult(await listIntakeLinks(input));
export const createIntakeLinkWorkflow = async (input: SealedRef) => toWorkflowResult(await createIntakeLink(input));
export const getIntakeLinkWorkflow = async (input: SealedRef) => toWorkflowResult(await getIntakeLink(input));
export const acceptIntakeLinkWorkflow = async (input: SealedRef) => toWorkflowResult(await acceptIntakeLink(input));
export const deleteIntakeLinkWorkflow = async (input: SealedRef) => toWorkflowResult(await deleteIntakeLink(input));
