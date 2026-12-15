CREATE TABLE "workspace_slug_aliases" (
	"slug" text PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "slug" text;--> statement-breakpoint
-- backfill: each workspace's short name from its name, like src/shared/ws-slug.ts wsSlugFrom ("Acme Design" ->
-- "acme-design"), oldest first, "-2", "-3"… when it's taken
DO $$
DECLARE
  w record;
  base text;
  cand text;
  n int;
BEGIN
  FOR w IN SELECT id, name FROM "workspaces" WHERE "slug" IS NULL ORDER BY created_at, id LOOP
    base := lower(regexp_replace(normalize(w.name, NFKD), '[\u0300-\u036f]', '', 'g'));
    base := regexp_replace(base, '[^a-z0-9]+', '-', 'g');
    base := regexp_replace(base, '^-+|-+$', '', 'g');
    base := regexp_replace(left(base, 28), '-+$', '');
    IF base = '' THEN base := 'workspace'; ELSIF length(base) < 2 THEN base := base || '-ws'; END IF;
    cand := base; n := 1;
    WHILE EXISTS (SELECT 1 FROM "workspaces" WHERE "slug" = cand) LOOP
      n := n + 1; cand := base || '-' || n;
    END LOOP;
    UPDATE "workspaces" SET "slug" = cand WHERE id = w.id;
  END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "workspaces" ALTER COLUMN "slug" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_slug_aliases" ADD CONSTRAINT "workspace_slug_aliases_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_slug_aliases_ws_idx" ON "workspace_slug_aliases" USING btree ("workspace_id");--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_slug_unique" UNIQUE("slug");--> statement-breakpoint
-- Expand/contract (1.3.0 review): a 1.2.x server still running during the deploy inserts workspaces without a slug.
-- This trigger fills a NULL slug the same way as the backfill (taken ones, and earlier short names, get "-2", "-3"…),
-- before the NOT NULL check, so those inserts keep working. 1.3.0 always sends a slug, so it never fires for it.
CREATE OR REPLACE FUNCTION "workspaces_fill_slug"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  base text;
  cand text;
  n int;
BEGIN
  IF NEW."slug" IS NOT NULL THEN RETURN NEW; END IF;
  base := lower(regexp_replace(normalize(coalesce(NEW."name", ''), NFKD), '[̀-ͯ]', '', 'g'));
  base := regexp_replace(base, '[^a-z0-9]+', '-', 'g');
  base := regexp_replace(base, '^-+|-+$', '', 'g');
  base := regexp_replace(left(base, 28), '-+$', '');
  IF base = '' THEN base := 'workspace'; ELSIF length(base) < 2 THEN base := base || '-ws'; END IF;
  cand := base; n := 1;
  WHILE EXISTS (SELECT 1 FROM "workspaces" WHERE "slug" = cand) OR EXISTS (SELECT 1 FROM "workspace_slug_aliases" WHERE "slug" = cand) LOOP
    n := n + 1; cand := base || '-' || n;
  END LOOP;
  NEW."slug" := cand;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "workspaces_fill_slug" BEFORE INSERT ON "workspaces" FOR EACH ROW EXECUTE FUNCTION "workspaces_fill_slug"();
