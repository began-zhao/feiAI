CREATE TYPE "public"."batch_kind" AS ENUM('matrix', 'workflow');--> statement-breakpoint
CREATE TABLE "workflows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"canvas_id" uuid,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"graph" jsonb NOT NULL,
	"form" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "batches" ALTER COLUMN "tool" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "batches" ALTER COLUMN "provider" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "batches" ALTER COLUMN "model" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "batches" ALTER COLUMN "aspect_ratio" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "batches" ALTER COLUMN "count_per_item" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "batches" ALTER COLUMN "template_ids" SET DEFAULT '[]'::jsonb;--> statement-breakpoint
ALTER TABLE "batches" ADD COLUMN "kind" "batch_kind" DEFAULT 'matrix' NOT NULL;--> statement-breakpoint
ALTER TABLE "batches" ADD COLUMN "workflow_id" uuid;--> statement-breakpoint
ALTER TABLE "batches" ADD COLUMN "workflow" jsonb;--> statement-breakpoint
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_canvas_id_canvases_id_fk" FOREIGN KEY ("canvas_id") REFERENCES "public"."canvases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workflows_canvas_idx" ON "workflows" USING btree ("canvas_id") WHERE "workflows"."canvas_id" is not null;--> statement-breakpoint
CREATE INDEX "workflows_updated_idx" ON "workflows" USING btree ("updated_at");--> statement-breakpoint
ALTER TABLE "batches" ADD CONSTRAINT "batches_workflow_id_workflows_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflows"("id") ON DELETE set null ON UPDATE no action;