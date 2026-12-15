CREATE TABLE "github_pr_status" (
	"workspace_id" uuid NOT NULL,
	"repo" text NOT NULL,
	"number" integer NOT NULL,
	"state" text NOT NULL,
	"checks" text,
	"title" text DEFAULT '' NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "github_pr_status_workspace_id_repo_number_pk" PRIMARY KEY("workspace_id","repo","number")
);
--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "pr" text;--> statement-breakpoint
ALTER TABLE "github_pr_status" ADD CONSTRAINT "github_pr_status_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "github_pr_status_repo_idx" ON "github_pr_status" USING btree ("repo","number");