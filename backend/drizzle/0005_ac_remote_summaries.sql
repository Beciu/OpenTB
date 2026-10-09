CREATE TABLE IF NOT EXISTS "ac_remote_summaries" (
	"pubkey" text PRIMARY KEY NOT NULL,
	"created_at" bigint NOT NULL,
	"totals" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
