CREATE TABLE "dm_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"sender" "actor_type" NOT NULL,
	"body" text NOT NULL,
	"refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"context" jsonb,
	"board_id" uuid,
	"target_session_id" uuid,
	"from_session_id" uuid,
	"reply_to_id" uuid,
	"claimed_session_id" uuid,
	"fetched_at" timestamp with time zone,
	"seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dm_messages" ADD CONSTRAINT "dm_messages_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD CONSTRAINT "dm_messages_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD CONSTRAINT "dm_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD CONSTRAINT "dm_messages_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dm_messages_conv_idx" ON "dm_messages" USING btree ("agent_id","user_id","created_at");--> statement-breakpoint
CREATE INDEX "dm_messages_ws_idx" ON "dm_messages" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "dm_messages_agent_idx" ON "dm_messages" USING btree ("agent_id","created_at");