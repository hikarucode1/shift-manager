CREATE TABLE "swap_declines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"swap_request_id" uuid NOT NULL,
	"tutor_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "swap_declines_unique" UNIQUE("swap_request_id","tutor_id")
);
--> statement-breakpoint
ALTER TABLE "swap_declines" ADD CONSTRAINT "swap_declines_swap_request_id_swap_requests_id_fk" FOREIGN KEY ("swap_request_id") REFERENCES "public"."swap_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swap_declines" ADD CONSTRAINT "swap_declines_tutor_id_profiles_id_fk" FOREIGN KEY ("tutor_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swap_declines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON "swap_declines" FROM anon, authenticated;