import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";

const { listLeases, createLease, getLease, updateLease, deleteLease } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  retry: { maximumAttempts: 3 },
});

export const listLeasesWorkflow = async (input: SealedRef) => toWorkflowResult(await listLeases(input));
export const createLeaseWorkflow = async (input: SealedRef) => toWorkflowResult(await createLease(input));
export const getLeaseWorkflow = async (input: SealedRef) => toWorkflowResult(await getLease(input));
export const updateLeaseWorkflow = async (input: SealedRef) => toWorkflowResult(await updateLease(input));
export const deleteLeaseWorkflow = async (input: SealedRef) => toWorkflowResult(await deleteLease(input));
