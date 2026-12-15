ALTER TABLE "boards" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cards" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "board_views_user_idx" ON "board_views" USING btree ("user_id","last_viewed_at");--> statement-breakpoint
CREATE INDEX "boards_deleted_idx" ON "boards" USING btree ("deleted_at") WHERE "boards"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "cards_owner_idx" ON "cards" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "cards_deleted_idx" ON "cards" USING btree ("deleted_at") WHERE "cards"."deleted_at" is not null;