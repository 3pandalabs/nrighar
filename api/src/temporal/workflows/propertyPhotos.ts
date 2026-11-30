import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";

const {
  addPropertyPhotoActivity,
  listPropertyPhotosActivity,
  deletePropertyPhotoActivity,
  listListingPhotosActivity,
} = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  retry: { maximumAttempts: 3 },
});

export const addPropertyPhotoWorkflow = async (input: SealedRef) => toWorkflowResult(await addPropertyPhotoActivity(input));
export const listPropertyPhotosWorkflow = async (input: SealedRef) => toWorkflowResult(await listPropertyPhotosActivity(input));
export const deletePropertyPhotoWorkflow = async (input: SealedRef) => toWorkflowResult(await deletePropertyPhotoActivity(input));
export const listListingPhotosWorkflow = async (input: SealedRef) => toWorkflowResult(await listListingPhotosActivity(input));
