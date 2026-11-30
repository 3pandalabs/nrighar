import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { NativeConnection, Worker } from "@temporalio/worker";
import * as activities from "./activities/index.js";
import { temporalEnv } from "./env.js";
import { ensureSchedules } from "./schedules.js";
import { sealActivities } from "./sealActivities.js";

// Temporal's workflow bundler reads workflows/index.ts/.js straight off disk,
// independent of how this file itself is being run. Match the extension of
// *this* module's URL so the same worker.ts works both under `tsx watch`
// (URL ends in .ts, source read directly) and as compiled dist/*.js (URL
// ends in .js, no source present in the runtime image).
const workflowsPath = fileURLToPath(new URL(`./workflows/index${extname(import.meta.url)}`, import.meta.url));

async function run() {
  const connection = await NativeConnection.connect({ address: temporalEnv.address });
  try {
    const worker = await Worker.create({
      connection,
      namespace: temporalEnv.namespace,
      taskQueue: temporalEnv.taskQueue,
      workflowsPath,
      // Request-serving activities take and return only sealed refs, so no
      // request or response body reaches Temporal history (sealActivities.ts).
      activities: sealActivities(activities),
    });
    // Before run(), so a schedule that fires immediately finds a worker about
    // to poll — and after Worker.create(), so a bundling/registration error
    // fails the boot without having touched the server's schedule list.
    await ensureSchedules();

    console.log(`nrighar-worker: polling task queue "${temporalEnv.taskQueue}" at ${temporalEnv.address}`);
    await worker.run();
  } finally {
    await connection.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
