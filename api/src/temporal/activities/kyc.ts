import { and, desc, eq } from "drizzle-orm";
import { Context } from "@temporalio/activity";
import { ApplicationFailure } from "@temporalio/common";
import { db, schema } from "../../db/index.js";
import { getObject } from "../../plugins/r2.js";
import { kycEnv } from "../../lib/kyc/env.js";
import { extractKycDocument as runExtraction, isExtractableExtension } from "../../lib/kyc/extract.js";
import { runOfficialVerification, type OfficialVerificationInput } from "../../lib/kyc/officialVerify.js";
import type { KycExtractionResult, KycDocumentType } from "../../lib/kyc/schema.js";
import type { KycTarget } from "../sealed.js";

export type KycExtractionOutcome =
  | { kind: "extracted"; extraction: KycExtractionResult }
  | { kind: "unsupported_file_type" };

// The three steps below used to be separate activities, which put the
// extracted ID-document fields into Temporal history as activity results and
// inputs. They are now plain helpers run by the single verifyKycDocument
// activity at the bottom of this file, which returns only { id, status }.
async function extractKycDocument(input: { storagePath: string }): Promise<KycExtractionOutcome> {
  const ext = input.storagePath.split(".").pop() ?? "";
  if (!isExtractableExtension(ext)) {
    return { kind: "unsupported_file_type" };
  }
  if (!kycEnv.anthropicApiKey) {
    throw ApplicationFailure.create({
      message: "KYC extraction not configured: ANTHROPIC_API_KEY is missing on the Temporal worker",
      type: "kyc_not_configured",
      nonRetryable: true,
    });
  }
  const { buffer } = await getObject(input.storagePath);
  const extraction = await runExtraction(buffer, ext);
  return { kind: "extracted", extraction };
}

async function runOfficialKycCheck(input: OfficialVerificationInput) {
  return runOfficialVerification(input);
}

type PersistKycVerificationInput = {
  documentSource: "document" | "tenant_document";
  documentId: string;
  ownerId: string | null;
  tenantId: string | null;
  tenantUserId: string | null;
  docType: KycDocumentType | "unknown" | null;
  status: "manual_review" | "rejected" | "verified" | "failed";
  isValidDocument: boolean | null;
  extractedFields: Record<string, unknown> | null;
  qualityFlags: Record<string, unknown> | null;
  officialCheckStatus: string | null;
  officialCheckDetail: Record<string, unknown> | null;
  errorMessage: string | null;
};

async function persistKycVerification(input: PersistKycVerificationInput) {
  const [row] = await db.insert(schema.kycVerifications).values(input).returning({ id: schema.kycVerifications.id });

  // The only automated path that ever promotes a tenant's coarse-grained
  // kyc_status to 'verified' — self-service PATCHes from the tenant no
  // longer accept a kycStatus value at all (see routes/tenantProfile.ts).
  if (input.status === "verified") {
    if (input.tenantId) {
      await db.update(schema.tenants).set({ kycStatus: "verified" }).where(eq(schema.tenants.id, input.tenantId));
    }
    if (input.tenantUserId) {
      await db
        .update(schema.tenantProfiles)
        .set({ kycStatus: "verified" })
        .where(eq(schema.tenantProfiles.userId, input.tenantUserId));
    }
  }

  return row;
}

async function getKycVerification(input: { documentSource: "document" | "tenant_document"; documentId: string }) {
  const [row] = await db
    .select()
    .from(schema.kycVerifications)
    .where(
      and(
        eq(schema.kycVerifications.documentSource, input.documentSource),
        eq(schema.kycVerifications.documentId, input.documentId),
      ),
    )
    .orderBy(desc(schema.kycVerifications.createdAt))
    .limit(1);
  return row ?? null;
}

// Authz-checked read paths for the GET .../kyc-verification routes — confirm
// the caller owns the document row before returning anything, same
// ownerId/tenantUserId-scoping pattern as every other route in this app.
export async function getDocumentKycVerification(input: { documentId: string; ownerId: string }) {
  const [doc] = await db
    .select({ id: schema.documents.id })
    .from(schema.documents)
    .where(and(eq(schema.documents.id, input.documentId), eq(schema.documents.ownerId, input.ownerId)));
  if (!doc) throw ApplicationFailure.create({ type: "not_found", nonRetryable: true });
  return getKycVerification({ documentSource: "document", documentId: input.documentId });
}

export async function getTenantDocumentKycVerification(input: { documentId: string; userId: string }) {
  const [doc] = await db
    .select({ id: schema.tenantDocuments.id })
    .from(schema.tenantDocuments)
    .where(
      and(eq(schema.tenantDocuments.id, input.documentId), eq(schema.tenantDocuments.tenantUserId, input.userId)),
    );
  if (!doc) throw ApplicationFailure.create({ type: "not_found", nonRetryable: true });
  return getKycVerification({ documentSource: "tenant_document", documentId: input.documentId });
}

// Where the file lives, looked up from the document row so the workflow
// input carries only IDs.
async function storagePathFor(target: KycTarget): Promise<string> {
  const table = target.documentSource === "tenant_document" ? schema.tenantDocuments : schema.documents;
  const [doc] = await db.select({ storagePath: table.storagePath }).from(table).where(eq(table.id, target.documentId));
  if (!doc) throw ApplicationFailure.create({ type: "not_found", nonRetryable: true });
  return doc.storagePath;
}

function baseFor(target: KycTarget) {
  return {
    documentSource: target.documentSource,
    documentId: target.documentId,
    ownerId: target.ownerId ?? null,
    tenantId: target.tenantId ?? null,
    tenantUserId: target.tenantUserId ?? null,
  };
}

function failedRow(target: KycTarget, errorMessage: string): PersistKycVerificationInput {
  return {
    ...baseFor(target),
    docType: null,
    status: "failed",
    isValidDocument: null,
    extractedFields: null,
    qualityFlags: null,
    officialCheckStatus: null,
    officialCheckDetail: null,
    errorMessage,
  };
}

// The whole KYC pipeline, same decisions as the old workflow body. Input and
// result are IDs/status only. The error detail goes into the app's own
// kyc_verifications row (as before), never into Temporal.
export async function verifyKycDocument(target: KycTarget): Promise<{ id: string; status: string }> {
  const base = baseFor(target);
  let row: PersistKycVerificationInput;
  try {
    const outcome = await extractKycDocument({ storagePath: await storagePathFor(target) });

    if (outcome.kind === "unsupported_file_type") {
      row = {
        ...base,
        docType: null,
        status: "manual_review",
        isValidDocument: null,
        extractedFields: null,
        qualityFlags: null,
        officialCheckStatus: null,
        officialCheckDetail: null,
        errorMessage: "File type isn't supported for automated extraction; needs manual review.",
      };
    } else {
      const { extraction } = outcome;
      if (!extraction.is_valid_document) {
        row = {
          ...base,
          docType: extraction.documentType,
          status: "rejected",
          isValidDocument: false,
          extractedFields: extraction.fields,
          qualityFlags: extraction.quality_flags,
          officialCheckStatus: null,
          officialCheckDetail: null,
          errorMessage: extraction.rejection_reason,
        };
      } else {
        const officialCheck =
          extraction.documentType === "unknown"
            ? { status: "not_configured" as const, provider: null, detail: null }
            : await runOfficialKycCheck({
                docType: extraction.documentType,
                documentNumber: extraction.fields.document_number,
                fullName: extraction.fields.full_name,
                dateOfBirth: extraction.fields.date_of_birth,
              });
        const hasQualityIssue = Object.values(extraction.quality_flags).some(Boolean);
        const hasMissingFields = extraction.missing_mandatory_fields.length > 0;
        row = {
          ...base,
          docType: extraction.documentType,
          status: hasQualityIssue || hasMissingFields || officialCheck.status !== "verified" ? "manual_review" : "verified",
          isValidDocument: true,
          extractedFields: extraction.fields,
          qualityFlags: extraction.quality_flags,
          officialCheckStatus: officialCheck.status,
          officialCheckDetail: officialCheck.detail,
          errorMessage: null,
        };
      }
    }
  } catch (err) {
    // Retry (one more attempt, re-calling the model) unless this was the last
    // attempt or the failure is permanent; then record it as before.
    const finalAttempt =
      (err instanceof ApplicationFailure && err.nonRetryable) || Context.current().info.attempt >= 2;
    if (!finalAttempt) throw sanitized(err);
    row = failedRow(target, err instanceof Error ? err.message : String(err));
  }
  const saved = await persistKycVerification(row);
  return { id: saved.id, status: row.status };
}

// Workflow fallback when verifyKycDocument could not record its own outcome
// (timed out, or the insert itself kept failing).
export async function recordKycFailure(target: KycTarget): Promise<{ id: string; status: string }> {
  const saved = await persistKycVerification(failedRow(target, "Verification did not complete; needs manual review."));
  return { id: saved.id, status: "failed" };
}

// Rethrow without the message: pg/network/model errors can echo values, and
// failure messages are stored in Temporal history.
function sanitized(err: unknown): ApplicationFailure {
  if (err instanceof ApplicationFailure) {
    return ApplicationFailure.create({ type: err.type ?? "Error", message: err.type ?? "kyc failed", nonRetryable: !!err.nonRetryable });
  }
  return ApplicationFailure.create({ type: err instanceof Error ? err.name : "Error", message: "kyc failed" });
}
