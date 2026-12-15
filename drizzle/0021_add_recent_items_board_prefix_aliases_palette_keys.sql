CREATE TABLE "board_prefix_aliases" (
	"board_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"prefix" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_prefix_aliases_board_id_prefix_pk" PRIMARY KEY("board_id","prefix")
);
--> statement-breakpoint
CREATE TABLE "recent_items" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"item_id" uuid NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recent_items_user_id_workspace_id_kind_item_id_pk" PRIMARY KEY("user_id","workspace_id","kind","item_id")
);
--> statement-breakpoint
ALTER TABLE "board_prefix_aliases" ADD CONSTRAINT "board_prefix_aliases_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_prefix_aliases" ADD CONSTRAINT "board_prefix_aliases_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recent_items" ADD CONSTRAINT "recent_items_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recent_items" ADD CONSTRAINT "recent_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "board_prefix_aliases_ws_idx" ON "board_prefix_aliases" USING btree ("workspace_id","prefix");--> statement-breakpoint
CREATE INDEX "recent_items_user_idx" ON "recent_items" USING btree ("user_id","workspace_id","opened_at");--> statement-breakpoint
-- SPEC §11d item 10: label and board colours are palette keys (src/shared/palette.ts), not hex. An old hex maps to the key
-- with the same light value; any other hex (Trello imports, custom values) to the nearest allowed key; anything else to blue.
-- Labels use eight keys (no rose), boards eight (no slate).
UPDATE "labels" SET "color" = p.k FROM (VALUES ('blue', '#3343B8'), ('teal', '#0F766E'), ('amber', '#B45309'), ('violet', '#7C3AED'), ('red', '#BE123C'), ('sky', '#0369A1'), ('green', '#4D7C0F'), ('slate', '#475569'), ('slate', '#64748B')) AS p(k, h) WHERE upper("labels"."color") = p.h;--> statement-breakpoint
UPDATE "labels" AS t SET "color" = (SELECT p.k FROM (VALUES (0, 'blue', '#3343B8'), (1, 'teal', '#0F766E'), (2, 'amber', '#B45309'), (3, 'violet', '#7C3AED'), (4, 'red', '#BE123C'), (5, 'sky', '#0369A1'), (6, 'green', '#4D7C0F'), (7, 'slate', '#475569')) AS p(n, k, h) ORDER BY power(('x' || substr(t."color", 2, 2))::bit(8)::int - ('x' || substr(p.h, 2, 2))::bit(8)::int, 2) + power(('x' || substr(t."color", 4, 2))::bit(8)::int - ('x' || substr(p.h, 4, 2))::bit(8)::int, 2) + power(('x' || substr(t."color", 6, 2))::bit(8)::int - ('x' || substr(p.h, 6, 2))::bit(8)::int, 2), p.n LIMIT 1) WHERE t."color" ~* '^#[0-9a-f]{6}$';--> statement-breakpoint
UPDATE "labels" SET "color" = 'blue' WHERE "color" NOT IN ('blue', 'teal', 'amber', 'violet', 'red', 'sky', 'green', 'slate');
--> statement-breakpoint
UPDATE "boards" SET "color" = p.k FROM (VALUES ('blue', '#3343B8'), ('violet', '#7C3AED'), ('teal', '#0F766E'), ('red', '#BE123C'), ('amber', '#B45309'), ('sky', '#0369A1'), ('green', '#4D7C0F'), ('rose', '#9D174D')) AS p(k, h) WHERE upper("boards"."color") = p.h;--> statement-breakpoint
UPDATE "boards" AS t SET "color" = (SELECT p.k FROM (VALUES (0, 'blue', '#3343B8'), (1, 'violet', '#7C3AED'), (2, 'teal', '#0F766E'), (3, 'red', '#BE123C'), (4, 'amber', '#B45309'), (5, 'sky', '#0369A1'), (6, 'green', '#4D7C0F'), (7, 'rose', '#9D174D')) AS p(n, k, h) ORDER BY power(('x' || substr(t."color", 2, 2))::bit(8)::int - ('x' || substr(p.h, 2, 2))::bit(8)::int, 2) + power(('x' || substr(t."color", 4, 2))::bit(8)::int - ('x' || substr(p.h, 4, 2))::bit(8)::int, 2) + power(('x' || substr(t."color", 6, 2))::bit(8)::int - ('x' || substr(p.h, 6, 2))::bit(8)::int, 2), p.n LIMIT 1) WHERE t."color" ~* '^#[0-9a-f]{6}$';--> statement-breakpoint
UPDATE "boards" SET "color" = 'blue' WHERE "color" NOT IN ('blue', 'violet', 'teal', 'red', 'amber', 'sky', 'green', 'rose');
