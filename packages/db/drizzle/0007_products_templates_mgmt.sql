CREATE TYPE "public"."cutout_status" AS ENUM('none', 'pending', 'running', 'done', 'failed', 'manual');--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "cutout_status" "cutout_status" DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "cutout_error" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "cutout_locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "templates" ADD CONSTRAINT "templates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "products_list_idx" ON "products" USING btree ("created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "products_cutout_idx" ON "products" USING btree ("cutout_status") WHERE "products"."cutout_status" in ('pending', 'running');--> statement-breakpoint
-- 升级前已有透明图的商品视为手动上传，换原图前不会被自动抠图覆盖
UPDATE "products" SET "cutout_status" = 'manual' WHERE "cutout_image_key" IS NOT NULL;