import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";

const {
  submitApplication,
  listOwnApplications,
  getListingApplications,
  requestKycForApplication,
  decideApplication,
  listApplicationMessages,
  sendApplicationMessage,
} = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  retry: { maximumAttempts: 3 },
});

export const submitApplicationWorkflow = async (input: SealedRef) => toWorkflowResult(await submitApplication(input));
export const listOwnApplicationsWorkflow = async (input: SealedRef) => toWorkflowResult(await listOwnApplications(input));
export const getListingApplicationsWorkflow = async (input: SealedRef) => toWorkflowResult(await getListingApplications(input));
export const requestKycForApplicationWorkflow = async (input: SealedRef) => toWorkflowResult(await requestKycForApplication(input));
export const decideApplicationWorkflow = async (input: SealedRef) => toWorkflowResult(await decideApplication(input));
export const listApplicationMessagesWorkflow = async (input: SealedRef) => toWorkflowResult(await listApplicationMessages(input));
export const sendApplicationMessageWorkflow = async (input: SealedRef) => toWorkflowResult(await sendApplicationMessage(input));
