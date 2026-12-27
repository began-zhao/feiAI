DROP INDEX "workflows_canvas_idx";--> statement-breakpoint
ALTER TABLE "workflows" ADD COLUMN "scope" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "workflows_canvas_scope_idx" ON "workflows" USING btree ("canvas_id","scope");