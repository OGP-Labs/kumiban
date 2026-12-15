ALTER TABLE "webhooks" ADD COLUMN "failing_since" timestamp with time zone;--> statement-breakpoint
-- 1.4.0: card comments are their own event, comment.created. Endpoints that chose card.updated get it too.
UPDATE "webhooks" SET "events" = array_append("events", 'comment.created') WHERE 'card.updated' = ANY("events") AND NOT ('comment.created' = ANY("events"));--> statement-breakpoint
-- endpoints already failing start their 3-day streak now
UPDATE "webhooks" SET "failing_since" = now() WHERE "failures" > 0 AND "active" = true;
