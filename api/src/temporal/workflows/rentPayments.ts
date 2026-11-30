import { proxyActivities } from "@temporalio/workflow";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";

const { listRentPayments, upsertRentPayment, deleteRentPayment } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  retry: { maximumAttempts: 3 },
});

export const listRentPaymentsWorkflow = async (input: SealedRef) => toWorkflowResult(await listRentPayments(input));
export const upsertRentPaymentWorkflow = async (input: SealedRef) => toWorkflowResult(await upsertRentPayment(input));
export const deleteRentPaymentWorkflow = async (input: SealedRef) => toWorkflowResult(await deleteRentPayment(input));
