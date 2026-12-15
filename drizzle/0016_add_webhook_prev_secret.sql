ALTER TABLE "webhooks" ADD COLUMN "prev_secret" text;--> statement-breakpoint
ALTER TABLE "webhooks" ADD COLUMN "prev_secret_until" timestamp with time zone;