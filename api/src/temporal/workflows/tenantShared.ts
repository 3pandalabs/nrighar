import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";

const { getTenantProfileByOwner, listTenantDocumentsByOwner } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  retry: { maximumAttempts: 3 },
});

export const getTenantProfileByOwnerWorkflow = async (input: SealedRef) => toWorkflowResult(await getTenantProfileByOwner(input));
export const listTenantDocumentsByOwnerWorkflow = async (input: SealedRef) => toWorkflowResult(await listTenantDocumentsByOwner(input));
