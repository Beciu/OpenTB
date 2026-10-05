CREATE TABLE IF NOT EXISTS "server_meta" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL
);--> statement-breakpoint
INSERT INTO "server_meta" ("key", "value") VALUES
	('server_id', gen_random_uuid()::text),
	('reporter_salt', gen_random_uuid()::text)
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ac_report_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vehicle_id" text NOT NULL,
	"status" text NOT NULL,
	"reported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"origin" text NOT NULL,
	"reporter" text
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ac_report_events_vehicle_idx" ON "ac_report_events" ("vehicle_id", "reported_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ac_report_events_reported_idx" ON "ac_report_events" ("reported_at");--> statement-breakpoint
INSERT INTO "ac_report_events" ("vehicle_id", "status", "reported_at", "origin")
SELECT "vehicle_id", "status", "reported_at", (SELECT "value" FROM "server_meta" WHERE "key" = 'server_id')
FROM "ac_reports";
