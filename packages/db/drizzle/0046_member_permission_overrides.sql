ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "granted_permissions" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "revoked_permissions" text[] DEFAULT '{}'::text[] NOT NULL;
