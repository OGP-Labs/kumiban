ALTER TABLE "agent_events" ADD COLUMN "posted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "push" text;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "stream_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "webhooks" ADD COLUMN "batch_at" timestamp with time zone;--> statement-breakpoint
-- 1.5.0: events an agent callback already had queued one by one count as posted, so nothing is sent twice
UPDATE "agent_events" SET "posted_at" = now() WHERE "agent_id" IN (SELECT "agent_id" FROM "webhooks" WHERE "agent_id" IS NOT NULL);
