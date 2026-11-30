import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";

const { listProperties, createProperty, getProperty, updateProperty, deleteProperty } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  retry: { maximumAttempts: 3 },
});

export const listPropertiesWorkflow = async (input: SealedRef) => toWorkflowResult(await listProperties(input));
export const createPropertyWorkflow = async (input: SealedRef) => toWorkflowResult(await createProperty(input));
export const getPropertyWorkflow = async (input: SealedRef) => toWorkflowResult(await getProperty(input));
export const updatePropertyWorkflow = async (input: SealedRef) => toWorkflowResult(await updateProperty(input));
export const deletePropertyWorkflow = async (input: SealedRef) => toWorkflowResult(await deleteProperty(input));
