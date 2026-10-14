-- The stops of info.stb's lines, from its own per-line stop lists: on the
-- map every bus, tram and trolleybus stop is info.stb's, never GTFS's;
-- GTFS keeps only the stops of the lines info.stb doesn't carry (the
-- metro). Rebuilt after every info.stb sweep (services/stopCatalog.ts).
CREATE TABLE IF NOT EXISTS "info_stb_stops" (
	"stop_id" text PRIMARY KEY NOT NULL,
	"stop_name" text NOT NULL,
	"stop_desc" text NOT NULL,
	"stop_lat" double precision NOT NULL,
	"stop_lon" double precision NOT NULL
);--> statement-breakpoint
-- GTFS stop ids the map no longer shows → the info.stb stop at the same
-- place, so favourites and followed stops saved under the old id move.
CREATE TABLE IF NOT EXISTS "stop_moves" (
	"gtfs_stop_id" text PRIMARY KEY NOT NULL,
	"info_stb_stop_id" text NOT NULL,
	"distance_m" real NOT NULL
);
