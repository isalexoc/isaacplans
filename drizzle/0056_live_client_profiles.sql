CREATE TABLE IF NOT EXISTS "live_client_profiles" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"contact_id" text,
	"data" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "live_client_profiles_owner_contact_idx" ON "live_client_profiles" ("owner_user_id","contact_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "live_client_profiles_updated_idx" ON "live_client_profiles" ("owner_user_id","updated_at");