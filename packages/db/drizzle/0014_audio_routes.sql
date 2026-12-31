CREATE TABLE "audio_routes" (
	"role" text PRIMARY KEY NOT NULL,
	"channel_id" uuid,
	"protocol" text NOT NULL,
	"model" text NOT NULL,
	"voices" text[] NOT NULL,
	"price" integer NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audio_routes" ADD CONSTRAINT "audio_routes_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE set null ON UPDATE no action;