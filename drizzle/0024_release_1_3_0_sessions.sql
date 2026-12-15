CREATE TABLE "session_cards" (
	"card_id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"note" text,
	"stage" text,
	"since" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "listened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "worked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "closed_by" text;--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "owner_session_id" uuid;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD COLUMN "thread_session_id" uuid;--> statement-breakpoint
ALTER TABLE "session_cards" ADD CONSTRAINT "session_cards_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_cards" ADD CONSTRAINT "session_cards_session_id_agent_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_cards" ADD CONSTRAINT "session_cards_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_cards" ADD CONSTRAINT "session_cards_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "session_cards_session_idx" ON "session_cards" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "session_cards_ws_idx" ON "session_cards" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "decisions_owner_session_idx" ON "decisions" USING btree ("owner_session_id");--> statement-breakpoint
CREATE INDEX "dm_messages_thread_idx" ON "dm_messages" USING btree ("agent_id","user_id","thread_session_id","created_at");--> statement-breakpoint
-- Backfill: a decision belongs to the session acting on it (handled_by), else the one that asked (origin), only
-- while that session hasn't ended (no ended_at, seen in the last 2 hours); otherwise it stays NULL, agent-wide.
UPDATE "decisions" SET "owner_session_id" = coalesce("handled_by"->>'session_id', "origin"->>'session_id')::uuid
  WHERE "kind" = 'card' AND "from_type" = 'agent' AND coalesce("handled_by"->>'session_id', "origin"->>'session_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  AND EXISTS (SELECT 1 FROM "agent_sessions" s WHERE s."id"::text = coalesce("handled_by"->>'session_id', "origin"->>'session_id')
    AND s."ended_at" IS NULL AND s."last_seen_at" > now() - interval '2 hours');--> statement-breakpoint
-- Backfill: the card an agent's session works on now becomes that session's hold.
INSERT INTO "session_cards" ("card_id", "session_id", "agent_id", "workspace_id", "note", "since")
  SELECT a."working_card_id", a."working_session_id", a."id", a."workspace_id", a."working_note", coalesce(a."working_at", now())
  FROM "agents" a JOIN "agent_sessions" s ON s."id" = a."working_session_id" AND s."agent_id" = a."id"
  JOIN "cards" k ON k."id" = a."working_card_id" AND k."workspace_id" = a."workspace_id"
  WHERE a."working_card_id" IS NOT NULL AND a."removed_at" IS NULL
  ON CONFLICT ("card_id") DO NOTHING;
