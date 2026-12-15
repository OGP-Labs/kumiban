CREATE TABLE "slack_inbound" (
	"event_id" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"slack_user_id" text NOT NULL,
	"text" text NOT NULL,
	"done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "slack_links" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
CREATE INDEX "slack_inbound_pending_idx" ON "slack_inbound" USING btree ("created_at") WHERE "slack_inbound"."done_at" is null;--> statement-breakpoint
ALTER TABLE "slack_links" ADD CONSTRAINT "slack_links_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE set null ON UPDATE no action;