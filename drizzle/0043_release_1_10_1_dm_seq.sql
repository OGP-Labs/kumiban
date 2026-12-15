ALTER TABLE "dm_messages" ADD COLUMN "seq" bigserial NOT NULL;--> statement-breakpoint
CREATE INDEX "dm_messages_order_idx" ON "dm_messages" USING btree ("agent_id","user_id","created_at","seq");