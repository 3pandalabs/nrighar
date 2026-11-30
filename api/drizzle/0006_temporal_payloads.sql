CREATE TABLE IF NOT EXISTS "temporal_payloads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ciphertext" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_temporal_payloads_expires" ON "temporal_payloads" USING btree ("expires_at");
