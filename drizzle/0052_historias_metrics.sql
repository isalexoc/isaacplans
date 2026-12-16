CREATE TABLE IF NOT EXISTS "historias_metrics" (
	"id" text PRIMARY KEY NOT NULL,
	"episode_id" text NOT NULL,
	"platform" text NOT NULL,
	"day" date NOT NULL,
	"status" text NOT NULL,
	"views" integer,
	"likes" integer,
	"comments" integer,
	"shares" integer,
	"saves" integer,
	"reach" integer,
	"avg_watch_ms" integer,
	"external_id" text,
	"permalink" text,
	"note" text,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "historias_metrics_episode_idx" ON "historias_metrics" ("episode_id","platform","day");