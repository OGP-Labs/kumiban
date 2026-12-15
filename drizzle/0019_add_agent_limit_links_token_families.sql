ALTER TABLE "agents" ADD COLUMN "capped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "cap_resets_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "cap_note" text;--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "links" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD COLUMN "links" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "oauth_tokens" ADD COLUMN "family" text;--> statement-breakpoint
ALTER TABLE "oauth_tokens" ADD COLUMN "used_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "oauth_tokens_family_idx" ON "oauth_tokens" USING btree ("family");