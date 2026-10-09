CREATE TABLE IF NOT EXISTS "fleet_seen" (
	"fleet" text PRIMARY KEY NOT NULL,
	"first_seen" timestamp with time zone NOT NULL,
	"last_seen" timestamp with time zone NOT NULL,
	"last_line" text,
	"plate" text,
	"seen_info_stb" boolean DEFAULT false NOT NULL,
	"seen_mobi" boolean DEFAULT false NOT NULL,
	"passenger_counts" boolean DEFAULT false NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fleet_week" (
	"week" text NOT NULL,
	"fleet" text NOT NULL,
	"lines" text[] DEFAULT '{}' NOT NULL,
	"first_at" timestamp with time zone NOT NULL,
	"last_at" timestamp with time zone NOT NULL,
	CONSTRAINT "fleet_week_pk" PRIMARY KEY ("week", "fleet")
);
