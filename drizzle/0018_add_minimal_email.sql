ALTER TABLE "workspace_members" ADD COLUMN "minimal_email" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "minimal_email" boolean DEFAULT false NOT NULL;