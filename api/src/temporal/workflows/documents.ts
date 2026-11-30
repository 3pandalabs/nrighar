import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";
import { startKycChildren } from "./kycChildren.js";

const { listDocuments, createDocument, deleteDocument } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  retry: { maximumAttempts: 3 },
});

export const listDocumentsWorkflow = async (input: SealedRef) => toWorkflowResult(await listDocuments(input));

// A kyc-typed document starts a fire-and-forget verification child. The
// activity reports which (IDs only); the row itself stays sealed.
export const createDocumentWorkflow = async (input: SealedRef) => {
  const out = await createDocument(input);
  await startKycChildren(out.kyc);
  return toWorkflowResult(out);
};

export const deleteDocumentWorkflow = async (input: SealedRef) => toWorkflowResult(await deleteDocument(input));
