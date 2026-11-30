import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";

const { listPayLinks, createPayLink, getPayLink, openPayLink, claimPayLinkPaid } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  retry: { maximumAttempts: 3 },
});

export const listPayLinksWorkflow = async (input: SealedRef) => toWorkflowResult(await listPayLinks(input));
export const createPayLinkWorkflow = async (input: SealedRef) => toWorkflowResult(await createPayLink(input));
export const getPayLinkWorkflow = async (input: SealedRef) => toWorkflowResult(await getPayLink(input));
export const openPayLinkWorkflow = async (input: SealedRef) => toWorkflowResult(await openPayLink(input));
export const claimPayLinkPaidWorkflow = async (input: SealedRef) => toWorkflowResult(await claimPayLinkPaid(input));
