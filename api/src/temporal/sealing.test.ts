// Guards the IDs-only rule for Temporal payloads (knowledge_base/infra/README.md
// rule 2): no password, token, presigned URL, PII or amount may appear in a
// workflow input, workflow result, activity input/result or failure message.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ApplicationFailure } from "@temporalio/common";

// env.ts requires these at import time; nothing here connects to them.
for (const k of ["DATABASE_URL", "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_ENDPOINT"]) {
  process.env[k] ??= "test";
}
process.env.JWT_SECRET ??= "test-jwt-secret";

const vault = await import("./vault.js");
const { sealActivities, sanitizeFailure } = await import("./sealActivities.js");
const { UNSEALED_ACTIVITIES, isSealedRef, toWorkflowResult } = await import("./sealed.js");
const { setTemporalClientForTests } = await import("./client.js");
const { runWorkflow } = await import("./runWorkflow.js");
const realActivities = await import("./activities/index.js");

// In-memory stand-in for the temporal_payloads table.
const rows = new Map<string, { ciphertext: string; expiresAt: Date }>();
vault.setVaultStore({
  async put(id, ciphertext, expiresAt) {
    rows.set(id, { ciphertext, expiresAt });
  },
  async get(id) {
    return rows.get(id);
  },
  async del(ids) {
    for (const id of ids) rows.delete(id);
  },
  async purgeExpired(now) {
    let n = 0;
    for (const [id, r] of rows) if (r.expiresAt < now) (rows.delete(id), n++);
    return n;
  },
});

// Values that must never show up in anything Temporal stores.
const SECRETS = {
  email: "priya.sharma@example.com",
  password: "Hunter2-very-secret",
  accessToken: "eyJhbGciOiJIUzI1NiJ9.access.sig",
  refreshToken: "11111111-2222-3333-4444-555555555555.refreshsecret",
  presignedUrl: "https://r2.example/nrighar-documents/x?X-Amz-Signature=abc123",
  fullName: "Priya Sharma",
  phone: "+91 98765 43210",
  upi: "priya@okhdfc",
  rent: "45000",
  pan: "ABCDE1234F",
  message: "Please call me about the flat",
};
const SENSITIVE = Object.values(SECRETS);

function assertClean(label: string, value: unknown) {
  const json = JSON.stringify(value) ?? "";
  for (const s of SENSITIVE) assert.ok(!json.includes(s), `${label} leaks "${s}": ${json}`);
}

// A response that carries every kind of sensitive field at once.
const sensitiveResponse = {
  accessToken: SECRETS.accessToken,
  refreshToken: SECRETS.refreshToken,
  user: { id: "u-1", email: SECRETS.email, role: "owner" },
  url: SECRETS.presignedUrl,
  fullName: SECRETS.fullName,
  phone: SECRETS.phone,
  upiVpa: SECRETS.upi,
  monthlyRent: SECRETS.rent,
  extracted: { document_number: SECRETS.pan },
};

test("vault: ciphertext holds no plaintext, round-trips, and is bound to its row id", async () => {
  const ref = await vault.seal({ email: SECRETS.email, password: SECRETS.password });
  assert.ok(isSealedRef(ref));
  assertClean("sealed ref", ref);
  const stored = rows.get(ref.sealed)!;
  assertClean("stored ciphertext", stored.ciphertext);
  assert.deepEqual(await vault.unseal(ref), { email: SECRETS.email, password: SECRETS.password });

  // Ciphertext moved to another row id fails authentication (AAD).
  const other = await vault.seal(null);
  rows.set(other.sealed, { ...stored });
  await assert.rejects(vault.unseal(other));

  // undefined (a 204 route's result) survives.
  assert.equal(await vault.unseal(await vault.seal(undefined)), undefined);

  await vault.discard(ref, other);
  assert.equal(rows.has(ref.sealed), false);
});

test("vault: a missing or expired row fails with a code, not data", async () => {
  const ref = await vault.seal({ password: SECRETS.password });
  rows.get(ref.sealed)!.expiresAt = new Date(Date.now() - 1000);
  await assert.rejects(vault.unseal(ref), (err: unknown) => {
    assert.ok(err instanceof ApplicationFailure);
    assert.equal(err.type, "sealed_payload_missing");
    assertClean("missing-row failure", { m: err.message, d: err.details });
    return true;
  });
  assert.equal(await vault.purgeExpiredSealed(), 1);
});

test("every request-serving activity is sealed; the IDs-only allow-list still exists", async () => {
  const names = Object.keys(realActivities).filter((k) => typeof (realActivities as Record<string, unknown>)[k] === "function");
  for (const u of UNSEALED_ACTIVITIES) assert.ok(names.includes(u), `allow-listed activity ${u} no longer exists`);
  // The KYC pipeline helpers must not be registered as activities any more:
  // their inputs/results were the extracted ID-document fields.
  for (const gone of ["extractKycDocument", "runOfficialKycCheck", "persistKycVerification"]) {
    assert.ok(!names.includes(gone), `${gone} is registered as an activity again`);
  }

  // Same names as the real worker registers, each returning sensitive data.
  const fakes = Object.fromEntries(names.map((n) => [n, async () => sensitiveResponse]));
  const wrapped = sealActivities(fakes) as Record<string, (input: unknown) => Promise<unknown>>;
  const input = await vault.seal({ email: SECRETS.email, password: SECRETS.password });
  for (const n of names) {
    if ((UNSEALED_ACTIVITIES as readonly string[]).includes(n)) {
      assert.equal(wrapped[n], fakes[n], `${n} should be registered unchanged`);
      continue;
    }
    const out = await wrapped[n](input);
    assert.ok(isSealedRef(out), `${n} returned an unsealed result`);
    assertClean(`activity ${n} result`, out);
    assertClean(`workflow result for ${n}`, toWorkflowResult(out as never));
  }
});

test("KYC routing hints carry IDs only; intake response stays { ok }", async () => {
  const row = {
    id: "d-1",
    ownerId: "o-1",
    tenantUserId: "t-1",
    docType: "kyc",
    title: `${SECRETS.fullName} — aadhaar.pdf`,
    storagePath: `o-1/intake/x/${SECRETS.fullName}.pdf`,
  };
  const wrapped = sealActivities({
    createDocument: async () => row,
    createTenantDocument: async () => row,
    finalizeIntakeSubmission: async () => ({
      ok: true,
      tenantId: "tn-1",
      ownerId: "o-1",
      documents: [{ id: "d-1", storagePath: row.storagePath }],
    }),
  }) as Record<string, (input: unknown) => Promise<any>>;
  const input = await vault.seal({});

  const doc = await wrapped.createDocument(input);
  assert.deepEqual(doc.kyc, [{ documentSource: "document", documentId: "d-1", ownerId: "o-1" }]);
  const tdoc = await wrapped.createTenantDocument(input);
  assert.deepEqual(tdoc.kyc, [{ documentSource: "tenant_document", documentId: "d-1", tenantUserId: "t-1" }]);
  const intake = await wrapped.finalizeIntakeSubmission(input);
  assert.deepEqual(intake.kyc, [{ documentSource: "document", documentId: "d-1", ownerId: "o-1", tenantId: "tn-1" }]);
  assert.deepEqual(await vault.unseal(intake), { ok: true });
  for (const o of [doc, tdoc, intake]) {
    assert.ok(!JSON.stringify(o).includes(SECRETS.fullName));
    assert.ok(!JSON.stringify(o).includes("storagePath"));
  }
});

test("failure messages are reduced to their type code", () => {
  const appErr = ApplicationFailure.create({
    type: "invalid_credentials",
    message: `bad password ${SECRETS.password} for ${SECRETS.email}`,
    details: [SECRETS.email],
    nonRetryable: true,
  });
  const a = sanitizeFailure("loginActivity", appErr);
  assert.equal(a.type, "invalid_credentials");
  assert.equal(a.nonRetryable, true);
  assertClean("sanitized app failure", { m: a.message, d: a.details });

  const pgErr = Object.assign(new Error(`invalid input syntax for type uuid: "${SECRETS.phone}"`), { code: "22P02" });
  const origError = console.error;
  console.error = () => {};
  const b = sanitizeFailure("getTenant", pgErr);
  console.error = origError;
  assert.equal(b.nonRetryable, false, "unexpected errors must stay retryable");
  assertClean("sanitized pg failure", { m: b.message, d: b.details });
});

test("runWorkflow: workflow args and result are sealed refs; the caller gets the real response", async () => {
  const captured: unknown[] = [];
  // Fake Temporal: records what would be stored in history and plays the
  // worker side (sealed activity + workflow wrapper) for one activity.
  const worker = sealActivities({ loginActivity: async (input: any) => ({ ...sensitiveResponse, echo: input.email }) }) as any;
  setTemporalClientForTests({
    workflow: {
      async execute(_type: string, opts: { args: unknown[] }) {
        captured.push({ args: opts.args });
        const result = toWorkflowResult(await worker.loginActivity(opts.args[0]));
        captured.push({ result });
        return result;
      },
    },
  } as never);

  const before = rows.size;
  const res = await runWorkflow<typeof sensitiveResponse & { echo: string }>("loginWorkflow", [
    { email: SECRETS.email, password: SECRETS.password },
  ]);
  assert.equal(res.accessToken, SECRETS.accessToken);
  assert.equal(res.echo, SECRETS.email);
  assertClean("workflow history", captured);
  assert.equal(rows.size, before, "sealed rows must be deleted once the request finishes");
});

test("workflow sources: every exported workflow takes a SealedRef unless allow-listed as IDs-only", () => {
  const dir = fileURLToPath(new URL("./workflows/", import.meta.url));
  // Input types for these are IDs only: ping text, nothing, or a KycTarget.
  const idsOnly = new Set(["pingWorkflow", "purgeExpiredSessionsWorkflow", "kycVerificationWorkflow"]);
  let seen = 0;
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
    const src = readFileSync(dir + f, "utf8");
    assert.ok(!src.includes("Parameters<typeof"), `${f}: workflow takes an activity's raw input type`);
    for (const m of src.matchAll(/export (?:const (\w+Workflow) = (.*)|async function (\w+Workflow)\((.*))/g)) {
      const name = m[1] ?? m[3];
      const sig = m[2] ?? m[4];
      seen++;
      if (idsOnly.has(name)) continue;
      assert.match(sig, /\(input: SealedRef\)/, `${f}: ${name} must take (input: SealedRef)`);
    }
  }
  assert.ok(seen > 60, `expected all workflows to be scanned, saw ${seen}`);
});
