ALTER TABLE "users" ADD COLUMN "time_zone" text;--> statement-breakpoint
-- One time zone per person. Carry the zone people saved for active hours over to the person (active hours
-- and notification times now read users.time_zone). user_notification_prefs.time_zone stays, unused and nullable, so an
-- instance from before 1.3.0 still reads it during a deploy (expand/contract); a later release drops it.
UPDATE "users" SET "time_zone" = "p"."time_zone" FROM "user_notification_prefs" "p" WHERE "p"."user_id" = "users"."id";--> statement-breakpoint
ALTER TABLE "user_notification_prefs" ALTER COLUMN "time_zone" DROP NOT NULL;
