-- Heating reports, kept apart from AC reports: the same tables, told apart
-- by "kind" ('ac' or 'heat'). Every row so far is an AC one.
ALTER TABLE "ac_report_events" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'ac' NOT NULL;--> statement-breakpoint
ALTER TABLE "ac_reports" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'ac' NOT NULL;--> statement-breakpoint
ALTER TABLE "ac_reports" DROP CONSTRAINT IF EXISTS "ac_reports_pkey";--> statement-breakpoint
ALTER TABLE "ac_reports" ADD PRIMARY KEY ("vehicle_id", "kind");--> statement-breakpoint
ALTER TABLE "ac_remote_summaries" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'ac' NOT NULL;--> statement-breakpoint
ALTER TABLE "ac_remote_summaries" DROP CONSTRAINT IF EXISTS "ac_remote_summaries_pkey";--> statement-breakpoint
ALTER TABLE "ac_remote_summaries" ADD PRIMARY KEY ("pubkey", "kind");
