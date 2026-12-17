CREATE TABLE "invite_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "invite_requests_email_idx" ON "invite_requests" USING btree ("email");--> statement-breakpoint
CREATE INDEX "invite_requests_created_idx" ON "invite_requests" USING btree ("created_at");
