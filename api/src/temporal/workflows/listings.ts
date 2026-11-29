import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";

const { createListing, listOwnListings, browseOpenListings, closeListing } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  retry: { maximumAttempts: 3 },
});

export const createListingWorkflow = async (input: SealedRef) => toWorkflowResult(await createListing(input));
export const listOwnListingsWorkflow = async (input: SealedRef) => toWorkflowResult(await listOwnListings(input));
export const browseOpenListingsWorkflow = async (input: SealedRef) => toWorkflowResult(await browseOpenListings(input));
export const closeListingWorkflow = async (input: SealedRef) => toWorkflowResult(await closeListing(input));
