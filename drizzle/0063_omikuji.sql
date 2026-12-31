CREATE TABLE "omikuji_draws" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tutor_id" uuid NOT NULL,
	"year" smallint NOT NULL,
	"fortune" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "omikuji_draws_unique" UNIQUE("tutor_id","year")
);
--> statement-breakpoint
ALTER TABLE "omikuji_draws" ADD CONSTRAINT "omikuji_draws_tutor_id_profiles_id_fk" FOREIGN KEY ("tutor_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "omikuji_draws" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON "omikuji_draws" FROM anon, authenticated;