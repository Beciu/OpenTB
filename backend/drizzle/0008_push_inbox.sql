-- Notifications for the Android app (endpoint "opentb-app:<uuid>"): the app
-- has no browser push service, so the server keeps its notifications here
-- until the app collects them (GET /push/inbox).
CREATE TABLE IF NOT EXISTS "push_inbox" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"endpoint" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "push_inbox_endpoint_idx" ON "push_inbox" ("endpoint");
