import { proxyActivities } from "@temporalio/workflow";
import type * as activities from "../activities/index.js";
import { toWorkflowResult, type SealedActivities, type SealedRef } from "../sealed.js";

const { signupActivity, loginActivity, refreshActivity, logoutActivity, getMeActivity } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  retry: { maximumAttempts: 3 },
});

// Own proxy: requesting a reset makes an outbound HTTP call to the shared
// mailer gateway, so 10s is too tight. maximumAttempts is 1 — a retry would
// invalidate the token it just mailed and send a second link, so a caller who
// clicked the first one would find it already dead. sendMail already swallows
// gateway failures internally, so nothing here throws on an undelivered mail.
// 15s, not more: runWorkflow.ts caps every workflow execution at 20 seconds, so
// an activity timeout above that could never fire — the workflow would die
// first and the caller would get a 500 instead of a clean failure.
const { requestPasswordResetActivity } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "15 seconds",
  retry: { maximumAttempts: 1 },
});

const { resetPasswordActivity } = proxyActivities<SealedActivities>({
  startToCloseTimeout: "10 seconds",
  // Not idempotent: it burns the token, so a retry after a partial failure
  // would report "invalid_or_expired_token" for a reset that actually worked.
  retry: { maximumAttempts: 1 },
});

// Own proxy: this one is not on an HTTP request's critical path, so it gets a
// timeout sized for a DELETE over a table that may have gone years without a
// purge, rather than the 10s the request-serving activities above share.
const { purgeExpiredSessionsActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "5 minutes",
  retry: { maximumAttempts: 3 },
});

export const signupWorkflow = async (input: SealedRef) => toWorkflowResult(await signupActivity(input));
export const loginWorkflow = async (input: SealedRef) => toWorkflowResult(await loginActivity(input));
export const refreshWorkflow = async (input: SealedRef) => toWorkflowResult(await refreshActivity(input));
export const logoutWorkflow = async (input: SealedRef) => toWorkflowResult(await logoutActivity(input));
export const getMeWorkflow = async (input: SealedRef) => toWorkflowResult(await getMeActivity(input));
export const requestPasswordResetWorkflow = async (input: SealedRef) => toWorkflowResult(await requestPasswordResetActivity(input));
export const resetPasswordWorkflow = async (input: SealedRef) => toWorkflowResult(await resetPasswordActivity(input));

// Started by a daily Temporal schedule (see ../schedules.ts), never by a route.
export const purgeExpiredSessionsWorkflow = () => purgeExpiredSessionsActivity();
