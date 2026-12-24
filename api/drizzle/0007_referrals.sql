-- Ambassador referrals (org program, 2026-12-23; lib/referrals). A helper
-- shares a link with ?ref=CODE; the code is kept on the account at sign-up and
-- never changes. The person signing up gets NOTHING (Google Play bans
-- incentivised installs). GET /metrics reports counts per code only.
-- All columns are nullable, so existing rows need no backfill. Idempotent.
--
-- ref_code: set once by POST /auth/signup, never later.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "ref_code" text;
--> statement-breakpoint
-- Keyed hashes (HMAC) only, never the raw value: the browser's random device id
-- (every sign-up, so a later referred account on the same device is caught) and
-- the IPv4 /24 or IPv6 /48 of a referred sign-up (cleared after 48 h by the
-- daily purge schedule; it only serves the 24 h burst check).
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "device_hash" text;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "ref_net_hash" text;
--> statement-breakpoint
-- null = clean; else same_device | ip_burst | no_real_data. Flagged users never count.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "ref_flag_reason" text;
--> statement-breakpoint
-- First property added with real data; set once.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "activated_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_users_ref_code" ON "users" ("ref_code") WHERE "ref_code" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_users_device_hash" ON "users" ("device_hash") WHERE "device_hash" IS NOT NULL;
--> statement-breakpoint
-- Owners who already have a property are already activated.
UPDATE "users" u SET "activated_at" = p.first FROM (
  SELECT "owner_id", min("created_at") AS first FROM "properties" GROUP BY "owner_id"
) p WHERE p."owner_id" = u."id" AND u."activated_at" IS NULL;
