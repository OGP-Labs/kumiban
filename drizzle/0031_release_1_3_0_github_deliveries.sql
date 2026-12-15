CREATE TABLE "github_deliveries" (
	"delivery_id" text PRIMARY KEY NOT NULL,
	"event" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "oauth_tokens" ADD COLUMN "grace_used_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "github_deliveries_created_idx" ON "github_deliveries" USING btree ("created_at");