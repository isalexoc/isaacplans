CREATE TABLE IF NOT EXISTS "ad_spend_campaigns" (
	"id" text PRIMARY KEY NOT NULL,
	"account" text NOT NULL,
	"meta_campaign_id" text NOT NULL,
	"name" text NOT NULL,
	"billable_from" date NOT NULL,
	"billable_until" date,
	"synced_through" date,
	"created_by" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ad_spend_days" (
	"account" text NOT NULL,
	"meta_campaign_id" text NOT NULL,
	"day" date NOT NULL,
	"spend_cents" integer NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"synced_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ad_spend_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"account" text NOT NULL,
	"kind" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"reported_cents" integer,
	"occurred_on" date NOT NULL,
	"method" text,
	"reference" text,
	"note" text,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"reviewed_by" text,
	"reviewed_at" timestamp,
	"review_note" text,
	"voided_by" text,
	"voided_at" timestamp,
	"void_note" text,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ad_spend_sync" (
	"account" text PRIMARY KEY NOT NULL,
	"ad_account_id" text,
	"ad_account_name" text,
	"timezone" text,
	"currency" text,
	"last_attempt_at" timestamp,
	"last_success_at" timestamp,
	"last_error" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ad_spend_campaigns_account_campaign_idx" ON "ad_spend_campaigns" ("account","meta_campaign_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ad_spend_days_unique_idx" ON "ad_spend_days" ("account","meta_campaign_id","day");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ad_spend_entries_account_idx" ON "ad_spend_entries" ("account","status","occurred_on");