CREATE TYPE "public"."deviation_state" AS ENUM('likely', 'unlikely', 'unknown');--> statement-breakpoint
CREATE TABLE "ac_reports" (
	"vehicle_id" text PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"reported_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "alerts" (
	"id" integer PRIMARY KEY NOT NULL,
	"title" text,
	"message" text,
	"lines" jsonb,
	"created_at" bigint,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deviation_state" "deviation_state" DEFAULT 'unknown' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "calendar" (
	"service_id" text PRIMARY KEY NOT NULL,
	"monday" boolean DEFAULT false NOT NULL,
	"tuesday" boolean DEFAULT false NOT NULL,
	"wednesday" boolean DEFAULT false NOT NULL,
	"thursday" boolean DEFAULT false NOT NULL,
	"friday" boolean DEFAULT false NOT NULL,
	"saturday" boolean DEFAULT false NOT NULL,
	"sunday" boolean DEFAULT false NOT NULL,
	"start_date" text,
	"end_date" text
);
--> statement-breakpoint
CREATE TABLE "calendar_dates" (
	"service_id" text NOT NULL,
	"date" text NOT NULL,
	"exception_type" smallint NOT NULL,
	CONSTRAINT "calendar_dates_service_id_date_pk" PRIMARY KEY("service_id","date")
);
--> statement-breakpoint
CREATE TABLE "info_stb_timetable_cache" (
	"info_stb_line_id" integer NOT NULL,
	"info_stb_stop_id" text NOT NULL,
	"direction" smallint NOT NULL,
	"cached_at_date" text NOT NULL,
	"payload" jsonb NOT NULL,
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "info_stb_timetable_cache_info_stb_line_id_info_stb_stop_id_direction_pk" PRIMARY KEY("info_stb_line_id","info_stb_stop_id","direction")
);
--> statement-breakpoint
CREATE TABLE "model_attributes" (
	"model" text PRIMARY KEY NOT NULL,
	"has_ac" boolean DEFAULT true NOT NULL,
	"notes" text,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "route_polyline" (
	"route_id" text NOT NULL,
	"direction" smallint NOT NULL,
	"polyline" jsonb NOT NULL,
	"polyline_hash" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "route_polyline_route_id_direction_pk" PRIMARY KEY("route_id","direction")
);
--> statement-breakpoint
CREATE TABLE "route_shape_directions" (
	"route_id" text NOT NULL,
	"direction_id" smallint NOT NULL,
	"shape_id" text NOT NULL,
	CONSTRAINT "route_shape_directions_route_id_direction_id_pk" PRIMARY KEY("route_id","direction_id")
);
--> statement-breakpoint
CREATE TABLE "routes" (
	"route_id" text PRIMARY KEY NOT NULL,
	"route_short_name" text DEFAULT '' NOT NULL,
	"route_long_name" text DEFAULT '' NOT NULL,
	"route_color" text DEFAULT '' NOT NULL,
	"route_type" text DEFAULT '' NOT NULL,
	"info_stb_line_id" integer,
	"operator" text,
	"is_deviated" boolean,
	"alert_deviation_state" "deviation_state" DEFAULT 'unlikely' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "seed_meta" (
	"id" integer PRIMARY KEY NOT NULL,
	"vehicle_models_csv_sha256" text,
	"vehicle_ranges_csv_sha256" text,
	"model_attributes_csv_sha256" text,
	"gtfs_zip_sha256" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shape_points" (
	"shape_id" text NOT NULL,
	"seq" integer NOT NULL,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL,
	CONSTRAINT "shape_points_shape_id_seq_pk" PRIMARY KEY("shape_id","seq")
);
--> statement-breakpoint
CREATE TABLE "stop_times" (
	"trip_id" text NOT NULL,
	"stop_sequence" integer NOT NULL,
	"stop_id" text NOT NULL,
	"arrival_time" text,
	"departure_time" text,
	"pickup_type" smallint,
	"drop_off_type" smallint,
	CONSTRAINT "stop_times_trip_id_stop_sequence_pk" PRIMARY KEY("trip_id","stop_sequence")
);
--> statement-breakpoint
CREATE TABLE "stops" (
	"stop_id" text PRIMARY KEY NOT NULL,
	"stop_name" text DEFAULT '' NOT NULL,
	"stop_desc" text DEFAULT '' NOT NULL,
	"stop_lat" double precision,
	"stop_lon" double precision,
	"location_type" text DEFAULT '' NOT NULL,
	"parent_station" text DEFAULT '' NOT NULL,
	"platform_code" text,
	"level_id" text
);
--> statement-breakpoint
CREATE TABLE "trips" (
	"trip_id" text PRIMARY KEY NOT NULL,
	"route_id" text NOT NULL,
	"service_id" text NOT NULL,
	"shape_id" text,
	"direction_id" smallint,
	"headsign" text,
	"short_name" text
);
--> statement-breakpoint
CREATE TABLE "vehicle_models" (
	"fleet_no" text PRIMARY KEY NOT NULL,
	"transport_type" text DEFAULT 'tram' NOT NULL,
	"model" text NOT NULL,
	"sub_model" text,
	"registration" text,
	"year_built" integer,
	"depot" text,
	"notes" text,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vehicle_ranges" (
	"min_fleet" integer NOT NULL,
	"max_fleet" integer NOT NULL,
	"model" text NOT NULL,
	"transport_type" text NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vehicle_ranges_min_fleet_max_fleet_pk" PRIMARY KEY("min_fleet","max_fleet")
);
--> statement-breakpoint
ALTER TABLE "route_polyline" ADD CONSTRAINT "route_polyline_route_id_routes_route_id_fk" FOREIGN KEY ("route_id") REFERENCES "public"."routes"("route_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_alerts_last_seen" ON "alerts" USING btree ("last_seen_at");--> statement-breakpoint
CREATE INDEX "idx_stop_times_stop" ON "stop_times" USING btree ("stop_id");--> statement-breakpoint
CREATE INDEX "idx_stops_parent" ON "stops" USING btree ("parent_station");--> statement-breakpoint
CREATE INDEX "idx_trips_route" ON "trips" USING btree ("route_id");--> statement-breakpoint
CREATE INDEX "idx_trips_service" ON "trips" USING btree ("service_id");--> statement-breakpoint
CREATE INDEX "idx_trips_shape" ON "trips" USING btree ("shape_id");