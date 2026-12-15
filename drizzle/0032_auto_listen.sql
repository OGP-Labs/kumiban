ALTER TABLE "agent_sessions" ADD COLUMN "streamed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "calls" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "listen_mode" text DEFAULT 'automatic' NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "listen_every" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "returned_session_id" uuid;--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "returned_at" timestamp with time zone;