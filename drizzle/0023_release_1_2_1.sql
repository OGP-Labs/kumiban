CREATE TABLE "card_people" (
	"card_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "card_people_card_id_user_id_pk" PRIMARY KEY("card_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "uploader_session_id" uuid;--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "author_session_id" uuid;--> statement-breakpoint
ALTER TABLE "card_people" ADD CONSTRAINT "card_people_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_people" ADD CONSTRAINT "card_people_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_people" ADD CONSTRAINT "card_people_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "card_people_user_idx" ON "card_people" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "card_people_ws_idx" ON "card_people" USING btree ("workspace_id");