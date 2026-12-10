ALTER TYPE "public"."tool_kind" ADD VALUE 'edit';--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "source_result_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_source_result_id_results_id_fk" FOREIGN KEY ("source_result_id") REFERENCES "public"."results"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_source_idx" ON "tasks" USING btree ("source_result_id") WHERE "tasks"."source_result_id" is not null;