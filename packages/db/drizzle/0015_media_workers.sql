CREATE TABLE "media_workers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"last_seen" timestamp with time zone DEFAULT now() NOT NULL
);
