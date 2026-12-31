CREATE TABLE "voice_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grant_id" uuid NOT NULL,
	"actor" uuid,
	"action" text NOT NULL,
	"task_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voice_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"brand" text NOT NULL,
	"canvas" uuid NOT NULL,
	"purpose" text NOT NULL,
	"expires" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"model" text NOT NULL,
	"endpoint" text NOT NULL,
	"sample" text,
	"proof" text,
	"remote" text,
	"prompt" text,
	"next_check" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "voice_events" ADD CONSTRAINT "voice_events_grant_id_voice_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."voice_grants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_events" ADD CONSTRAINT "voice_events_actor_users_id_fk" FOREIGN KEY ("actor") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_grants" ADD CONSTRAINT "voice_grants_owner_users_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "voice_events_grant_idx" ON "voice_events" USING btree ("grant_id","created_at");--> statement-breakpoint
CREATE INDEX "voice_grants_owner_idx" ON "voice_grants" USING btree ("owner");--> statement-breakpoint
CREATE INDEX "voice_grants_check_idx" ON "voice_grants" USING btree ("status","next_check");