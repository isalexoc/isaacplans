ALTER TABLE "historias_episodes" ADD COLUMN IF NOT EXISTS "whatsapp_text" text;--> statement-breakpoint
ALTER TABLE "historias_episodes" ADD COLUMN IF NOT EXISTS "whatsapp_at" timestamp;--> statement-breakpoint
ALTER TABLE "historias_episodes" ADD COLUMN IF NOT EXISTS "stopped_at" timestamp;--> statement-breakpoint
ALTER TABLE "historias_episodes" ADD COLUMN IF NOT EXISTS "telegram_video_id" integer;--> statement-breakpoint
ALTER TABLE "historias_episodes" ADD COLUMN IF NOT EXISTS "shared_card_at" timestamp;--> statement-breakpoint
ALTER TABLE "historias_episodes" ADD COLUMN IF NOT EXISTS "reminders" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "historias_episodes" ADD COLUMN IF NOT EXISTS "last_reminder_at" timestamp;