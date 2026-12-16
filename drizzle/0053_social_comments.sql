CREATE TABLE IF NOT EXISTS "social_comment_sources" (
	"source" text PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"note" text,
	"checked_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "social_comments" (
	"id" text PRIMARY KEY NOT NULL,
	"platform" text NOT NULL,
	"external_id" text NOT NULL,
	"post_id" text NOT NULL,
	"parent_key" text,
	"author" text,
	"author_id" text,
	"body" text NOT NULL,
	"ours" boolean DEFAULT false NOT NULL,
	"source" text NOT NULL,
	"ad_name" text,
	"campaign" text,
	"post_title" text,
	"permalink" text,
	"status" text DEFAULT 'new' NOT NULL,
	"notify" text DEFAULT 'none' NOT NULL,
	"commented_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_comments_status_idx" ON "social_comments" ("status","commented_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_comments_parent_idx" ON "social_comments" ("parent_key");