CREATE INDEX "activity_card_idx" ON "activity_events" USING btree ("card_id");--> statement-breakpoint
-- 1.6.3: fetched_at is the chat receipt's one column; a message noted "Picked up" keeps its receipt
UPDATE "dm_messages" SET "fetched_at" = "picked_up_at" WHERE "fetched_at" IS NULL AND "picked_up_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "dm_messages" DROP COLUMN "picked_up_at";--> statement-breakpoint
ALTER TABLE "session_cards" DROP COLUMN "stage";--> statement-breakpoint
-- 1.6.3: decisions picked up before 1.6.1 get the owner session handled_by names, when that session still exists
UPDATE "decisions" d SET "owner_session_id" = s."id" FROM "agent_sessions" s WHERE d."owner_session_id" IS NULL AND d."handled_by" IS NOT NULL AND s."id"::text = d."handled_by"->>'session_id' AND s."workspace_id" = d."workspace_id" AND s."agent_id" = d."from_id";
