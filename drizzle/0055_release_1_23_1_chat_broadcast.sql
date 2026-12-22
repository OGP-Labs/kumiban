ALTER TABLE "dm_messages" ADD COLUMN "broadcast" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE TABLE "dm_recipients" (
	"message_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"fetched_at" timestamp with time zone,
	CONSTRAINT "dm_recipients_message_id_session_id_pk" PRIMARY KEY("message_id","session_id")
);
--> statement-breakpoint
ALTER TABLE "dm_recipients" ADD CONSTRAINT "dm_recipients_message_id_dm_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."dm_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_recipients" ADD CONSTRAINT "dm_recipients_session_id_agent_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dm_recipients" ADD CONSTRAINT "dm_recipients_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dm_recipients_session_idx" ON "dm_recipients" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "dm_recipients_ws_idx" ON "dm_recipients" USING btree ("workspace_id");
