CREATE TABLE "memories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"board_id" uuid,
	"title" text NOT NULL,
	"type" text NOT NULL,
	"why" text DEFAULT '' NOT NULL,
	"on" boolean DEFAULT true NOT NULL,
	"author_type" "actor_type" NOT NULL,
	"author_id" uuid,
	"added_by_id" uuid,
	"proposal_id" uuid,
	"updated_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memories_scope_check" CHECK (("memories"."scope" = 'workspace' and "memories"."board_id" is null) or ("memories"."scope" = 'board' and "memories"."board_id" is not null)),
	CONSTRAINT "memories_type_check" CHECK ("memories"."type" in ('rule', 'convention', 'fact', 'preference'))
);
--> statement-breakpoint
ALTER TABLE "memories" ADD CONSTRAINT "memories_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories" ADD CONSTRAINT "memories_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories" ADD CONSTRAINT "memories_added_by_id_users_id_fk" FOREIGN KEY ("added_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories" ADD CONSTRAINT "memories_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "memories_ws_scope_idx" ON "memories" USING btree ("workspace_id","scope","board_id");