ALTER TYPE "public"."provider_protocol" ADD VALUE 'dashscope';--> statement-breakpoint
ALTER TABLE "results" ADD COLUMN "poster_key" text;--> statement-breakpoint
ALTER TABLE "results" ADD COLUMN "duration_ms" integer;