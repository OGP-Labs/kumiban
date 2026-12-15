ALTER TABLE "workspaces" ADD COLUMN "trello_key_enc" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "trello_key_last4" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "trello_key_by" uuid;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "trello_key_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_trello_key_by_users_id_fk" FOREIGN KEY ("trello_key_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;