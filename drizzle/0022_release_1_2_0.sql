ALTER TABLE "boards" ADD COLUMN "adopt_same_owner" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN "adopt_others" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "picked_up_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "unpicked_alert_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "handed_from_id" uuid;--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "handed_notice_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD COLUMN "picked_up_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD COLUMN "unpicked_alert_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dm_messages" ADD COLUMN "handed_to_id" uuid;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN "workflow" jsonb;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "perm_lists" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "number" integer;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "decision_seq" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "decisions_ws_number_key" ON "decisions" USING btree ("workspace_id","number") WHERE "decisions"."number" is not null;--> statement-breakpoint
-- 1.2.0: existing decisions get their workspace's numbers in the order they were asked (D-1, D-2…); board
-- proposals get none. Each workspace's counter starts after its highest number.
UPDATE "decisions" AS d SET "number" = x.n FROM (SELECT "id", row_number() OVER (PARTITION BY "workspace_id" ORDER BY "created_at", "id") AS n FROM "decisions" WHERE "kind" = 'card') AS x WHERE d."id" = x."id";--> statement-breakpoint
UPDATE "workspaces" AS w SET "decision_seq" = coalesce((SELECT max(d."number") FROM "decisions" AS d WHERE d."workspace_id" = w."id"), 0);
