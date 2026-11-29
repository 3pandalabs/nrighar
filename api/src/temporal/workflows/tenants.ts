import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";

const { listTenants, createTenant, getTenant, updateTenant, deleteTenant } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  retry: { maximumAttempts: 3 },
});

export const listTenantsWorkflow = async (input: SealedRef) => toWorkflowResult(await listTenants(input));
export const createTenantWorkflow = async (input: SealedRef) => toWorkflowResult(await createTenant(input));
export const getTenantWorkflow = async (input: SealedRef) => toWorkflowResult(await getTenant(input));
export const updateTenantWorkflow = async (input: SealedRef) => toWorkflowResult(await updateTenant(input));
export const deleteTenantWorkflow = async (input: SealedRef) => toWorkflowResult(await deleteTenant(input));
