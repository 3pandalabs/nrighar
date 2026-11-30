import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { inArray, lt, eq } from "drizzle-orm";
import { ApplicationFailure } from "@temporalio/common";
import type { SealedRef } from "./sealed.js";

// Encrypted hand-off store for Temporal payloads. The api seals a request
// body here and passes only the row id into the workflow; the worker opens
// it inside the activity, seals the result the same way and returns that row
// id. Temporal history therefore holds opaque UUIDs instead of passwords,
// tokens, presigned URLs or PII (knowledge_base/infra/README.md rule 2).
//
// The rows live in the app's own Postgres, next to the data they describe,
// so this adds no new place where user data lives. They are deleted by the
// api as soon as the request finishes; TTL_MS plus the daily purge schedule
// catches anything an api crash left behind.

// Comfortably longer than runWorkflow's 20s execution timeout.
const TTL_MS = 10 * 60 * 1000;

export interface VaultStore {
  put(id: string, ciphertext: string, expiresAt: Date): Promise<void>;
  get(id: string): Promise<{ ciphertext: string; expiresAt: Date } | undefined>;
  del(ids: string[]): Promise<void>;
  purgeExpired(now: Date): Promise<number>;
}

// Default store: the temporal_payloads table. Imported lazily so unit tests
// can swap in a memory store without constructing a pg pool.
async function dbStore(): Promise<VaultStore> {
  const { db, schema } = await import("../db/index.js");
  const t = schema.temporalPayloads;
  return {
    async put(id, ciphertext, expiresAt) {
      await db.insert(t).values({ id, ciphertext, expiresAt });
    },
    async get(id) {
      const [row] = await db.select().from(t).where(eq(t.id, id));
      return row;
    },
    async del(ids) {
      if (ids.length) await db.delete(t).where(inArray(t.id, ids));
    },
    async purgeExpired(now) {
      const rows = await db.delete(t).where(lt(t.expiresAt, now)).returning({ id: t.id });
      return rows.length;
    },
  };
}

let storePromise: Promise<VaultStore> | undefined;
function store(): Promise<VaultStore> {
  storePromise ??= dbStore();
  return storePromise;
}

// Tests only.
export function setVaultStore(s: VaultStore): void {
  storePromise = Promise.resolve(s);
}

// Both containers (api and worker) already share JWT_SECRET, so the vault key
// is derived from it instead of adding another secret that would have to be
// set on both before deploy. HKDF with a distinct label keeps it independent
// of the JWT signing use.
let key: Buffer | undefined;
function vaultKey(): Buffer {
  if (!key) {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error("JWT_SECRET is required to seal Temporal payloads");
    key = Buffer.from(hkdfSync("sha256", secret, "nrighar-temporal-vault", "payload-v1", 32));
  }
  return key;
}

function encrypt(id: string, value: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", vaultKey(), iv);
  cipher.setAAD(Buffer.from(id));
  // Wrapped so `undefined` (a 204 route's result) round-trips.
  const plain = Buffer.from(JSON.stringify({ v: value }));
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64");
}

function decrypt(id: string, ciphertext: string): unknown {
  const buf = Buffer.from(ciphertext, "base64");
  const decipher = createDecipheriv("aes-256-gcm", vaultKey(), buf.subarray(0, 12));
  decipher.setAAD(Buffer.from(id));
  decipher.setAuthTag(buf.subarray(12, 28));
  const plain = Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]);
  return (JSON.parse(plain.toString("utf8")) as { v: unknown }).v;
}

export async function seal(value: unknown): Promise<SealedRef> {
  const id = randomUUID();
  await (await store()).put(id, encrypt(id, value), new Date(Date.now() + TTL_MS));
  return { sealed: id };
}

// Does not delete: an activity may be retried and must be able to re-open its
// input. The api deletes both rows once the request is done (discard).
export async function unseal<T = unknown>(ref: SealedRef): Promise<T> {
  const row = await (await store()).get(ref.sealed);
  if (!row || row.expiresAt.getTime() < Date.now()) {
    // No payload detail to leak here; non-retryable because a missing row
    // will not reappear.
    throw ApplicationFailure.create({ type: "sealed_payload_missing", message: "sealed payload missing", nonRetryable: true });
  }
  return decrypt(ref.sealed, row.ciphertext) as T;
}

export async function discard(...refs: (SealedRef | undefined)[]): Promise<void> {
  const ids = refs.filter((r): r is SealedRef => !!r).map((r) => r.sealed);
  await (await store()).del(ids);
}

export async function purgeExpiredSealed(): Promise<number> {
  return (await store()).purgeExpired(new Date());
}
