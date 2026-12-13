CREATE TABLE IF NOT EXISTS "ai_credit_ledger" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"kind" text NOT NULL,
	"amount_micros" integer NOT NULL,
	"note" text,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "historias_control" (
	"key" text PRIMARY KEY NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"paused_at" timestamp,
	"paused_by" text,
	"last_run" jsonb,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "historias_episodes" (
	"id" text PRIMARY KEY NOT NULL,
	"number" integer NOT NULL,
	"title" text NOT NULL,
	"format" text,
	"pillar" text,
	"hook" text,
	"status" text NOT NULL,
	"air_date" date,
	"duration_ms" integer,
	"cost_micros" integer DEFAULT 0 NOT NULL,
	"video_url" text,
	"cover_url" text,
	"results" jsonb,
	"note" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "historias_spend" (
	"id" text PRIMARY KEY NOT NULL,
	"episode_id" text,
	"provider" text NOT NULL,
	"what" text NOT NULL,
	"amount_micros" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_credit_ledger_provider_idx" ON "ai_credit_ledger" ("provider","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "historias_episodes_status_idx" ON "historias_episodes" ("status","air_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "historias_spend_provider_idx" ON "historias_spend" ("provider","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "historias_spend_episode_idx" ON "historias_spend" ("episode_id");