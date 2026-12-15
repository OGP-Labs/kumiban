ALTER TABLE "decisions" ALTER COLUMN "board_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "kind" text DEFAULT 'card' NOT NULL;--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "proposal" jsonb;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD COLUMN "decision_id" uuid;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD CONSTRAINT "dm_messages_decision_id_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "public"."decisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "decisions_one_pending_proposal" ON "decisions" USING btree ("from_id") WHERE "decisions"."kind" = 'board' and "decisions"."status" = 'open';