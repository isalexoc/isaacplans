CREATE TABLE IF NOT EXISTS "live_listen_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"lob" text,
	"language" text,
	"surface" text,
	"started_at" timestamp NOT NULL,
	"last_seen_at" timestamp NOT NULL,
	"ended_at" timestamp,
	"end_reason" text,
	"listened_ms" integer DEFAULT 0 NOT NULL,
	"connected_ms" integer DEFAULT 0 NOT NULL,
	"longest_deaf_ms" integer DEFAULT 0 NOT NULL,
	"reconnects" integer DEFAULT 0 NOT NULL,
	"drops" integer DEFAULT 0 NOT NULL,
	"objections_fired" integer DEFAULT 0 NOT NULL,
	"heard_audio" boolean DEFAULT false NOT NULL,
	"last_error" text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "live_listen_sessions_started_idx" ON "live_listen_sessions" ("started_at");