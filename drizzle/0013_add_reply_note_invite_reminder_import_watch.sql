ALTER TABLE "agents" ADD COLUMN "reply_note" text;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "reply_note_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "imports" ADD COLUMN "watched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "reminder_token_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "invitations_reminder_hash_key" ON "invitations" USING btree ("reminder_token_hash");