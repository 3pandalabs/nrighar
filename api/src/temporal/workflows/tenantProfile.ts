import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";
import { startKycChildren } from "./kycChildren.js";

const { getTenantProfile, updateTenantProfile, listTenantDocuments, createTenantDocument, deleteTenantDocument } =
  proxyActivities<SealedActivities>({
    startToCloseTimeout: "10 seconds",
    retry: { maximumAttempts: 3 },
  });

export const getTenantProfileWorkflow = async (input: SealedRef) => toWorkflowResult(await getTenantProfile(input));
export const updateTenantProfileWorkflow = async (input: SealedRef) => toWorkflowResult(await updateTenantProfile(input));
export const listTenantDocumentsWorkflow = async (input: SealedRef) => toWorkflowResult(await listTenantDocuments(input));

export const createTenantDocumentWorkflow = async (input: SealedRef) => {
  const out = await createTenantDocument(input);
  await startKycChildren(out.kyc);
  return toWorkflowResult(out);
};

export const deleteTenantDocumentWorkflow = async (input: SealedRef) => toWorkflowResult(await deleteTenantDocument(input));
