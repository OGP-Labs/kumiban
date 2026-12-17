CREATE TYPE "public"."billing_status" AS ENUM('active', 'past_due', 'canceling');--> statement-breakpoint
CREATE TABLE "stripe_events" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "billing_status" "billing_status";--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "current_period_end" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "grace_end" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "pending_interval" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "billing_email" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "editable_board_ids" uuid[];
