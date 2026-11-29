import { randomUUID } from "node:crypto";
import type { FastifyReply } from "fastify";
import { getTemporalClient } from "./client.js";
import { temporalEnv } from "./env.js";
import { toHttpFailure } from "./errors.js";
import { isSealedRef, type SealedRef } from "./sealed.js";
import { discard, seal, unseal } from "./vault.js";

export interface HttpFailure {
  status: number;
  body: { error: string };
}

// Every route handler's single call site: start `workflowType` on the shared
// task queue, wait for the result, and normalize any failure to an
// { status, body } pair the caller can reply with directly. A short
// workflowExecutionTimeout means a dead worker/Temporal server fails the HTTP
// request fast instead of hanging it indefinitely.
//
// IDs-only payloads: the request body never becomes a workflow argument and
// the response never becomes a workflow result. The input is sealed into the
// encrypted temporal_payloads table and the workflow gets only that row's id;
// the workflow returns the id of the sealed response, opened here. Both rows
// are deleted before returning. See vault.ts and sealed.ts.
export async function runWorkflow<T>(workflowType: string, args: [unknown]): Promise<T> {
  let inputRef: SealedRef | undefined;
  let resultRef: SealedRef | undefined;
  try {
    inputRef = await seal(args[0]);
    const client = await getTemporalClient();
    const result: unknown = await client.workflow.execute(workflowType, {
      taskQueue: temporalEnv.taskQueue,
      workflowId: `${workflowType}-${randomUUID()}`,
      workflowExecutionTimeout: "20 seconds",
      args: [inputRef],
    });
    if (!isSealedRef(result)) throw new Error("workflow returned an unsealed result");
    resultRef = result;
    return await unseal<T>(resultRef);
  } catch (err) {
    // getTemporalClient() itself can throw (e.g. a stale TEMPORAL_ADDRESS
    // failing to connect) — that used to happen outside this try/catch, so
    // toHttpFailure() never ran and sendWorkflow's `{ status, body } = err`
    // destructured undefined, crashing on `reply.code(undefined)` instead
    // of returning a clean 500. Moving the call in here means every
    // failure path — connection or workflow — goes through the same
    // fallback-to-500 handling in toHttpFailure().
    throw toHttpFailure(err);
  } finally {
    // Best effort: anything left behind expires and is purged daily.
    await discard(inputRef, resultRef).catch(() => {});
  }
}

// Shared route-handler shape: run the workflow, reply with its result on
// success, or with the mapped HTTP status/body on failure.
export async function sendWorkflow<T>(
  reply: FastifyReply,
  workflowType: string,
  args: [unknown],
  successStatus = 200,
): Promise<FastifyReply> {
  try {
    const result = await runWorkflow<T>(workflowType, args);
    return reply.code(successStatus).send(result);
  } catch (err) {
    const { status, body } = err as HttpFailure;
    return reply.code(status).send(body);
  }
}
