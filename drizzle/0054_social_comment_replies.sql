ALTER TABLE "social_comments" ADD COLUMN IF NOT EXISTS "reply_text" text;--> statement-breakpoint
ALTER TABLE "social_comments" ADD COLUMN IF NOT EXISTS "reply_at" timestamp;--> statement-breakpoint
ALTER TABLE "social_comments" ADD COLUMN IF NOT EXISTS "hidden" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "social_comments" ADD COLUMN IF NOT EXISTS "contact_id" text;