-- info.stb gives only today's timetable, so one is kept per day type
-- (weekday, Saturday, Sunday and public holidays) as each day comes:
-- a look-ahead window that runs into tomorrow uses tomorrow's kind
-- (services/istbTimetableSync.ts, services/dayType.ts).
ALTER TABLE "info_stb_timetable_cache" ADD COLUMN IF NOT EXISTS "day_type" text;--> statement-breakpoint
UPDATE "info_stb_timetable_cache" SET "day_type" = CASE extract(dow FROM to_date("cached_at_date", 'YYYYMMDD'))
  WHEN 0 THEN 'sunday' WHEN 6 THEN 'saturday' ELSE 'weekday' END
  WHERE "day_type" IS NULL;--> statement-breakpoint
ALTER TABLE "info_stb_timetable_cache" ALTER COLUMN "day_type" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "info_stb_timetable_cache" DROP CONSTRAINT IF EXISTS "info_stb_timetable_cache_info_stb_line_id_info_stb_stop_id_direction_pk";--> statement-breakpoint
ALTER TABLE "info_stb_timetable_cache" ADD CONSTRAINT "info_stb_timetable_cache_line_stop_direction_day_type_pk" PRIMARY KEY ("info_stb_line_id", "info_stb_stop_id", "direction", "day_type");
