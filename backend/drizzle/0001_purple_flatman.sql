CREATE TABLE "route_stops" (
	"route_id" text NOT NULL,
	"direction" smallint NOT NULL,
	"stops" jsonb NOT NULL,
	"stops_hash" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "route_stops_route_id_direction_pk" PRIMARY KEY("route_id","direction")
);
--> statement-breakpoint
ALTER TABLE "route_stops" ADD CONSTRAINT "route_stops_route_id_routes_route_id_fk" FOREIGN KEY ("route_id") REFERENCES "public"."routes"("route_id") ON DELETE cascade ON UPDATE no action;