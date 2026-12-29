CREATE TABLE "app"."projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."project_preferences" (
	"user_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"sidebar_open" boolean,
	"sidebar_width" integer,
	CONSTRAINT "project_preferences_user_id_project_id_pk" PRIMARY KEY("user_id","project_id"),
	CONSTRAINT "project_preferences_sidebar_width_check" CHECK ("app"."project_preferences"."sidebar_width" between 240 and 460)
);
--> statement-breakpoint
ALTER TABLE "app"."agent_shares" DROP CONSTRAINT "agent_shares_subject_holder_key";--> statement-breakpoint
ALTER TABLE "app"."conversations" DROP CONSTRAINT "conversations_root_check";--> statement-breakpoint
ALTER TABLE "app"."agent_shares" DROP CONSTRAINT "agent_shares_subject_check";--> statement-breakpoint
ALTER TABLE "app"."identity_login_requests" ALTER COLUMN "state" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."identity_login_requests" ALTER COLUMN "provider_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."identity_login_requests" ALTER COLUMN "nonce" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."identity_login_requests" ALTER COLUMN "code_verifier" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."identity_login_requests" ALTER COLUMN "next" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."conversations" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."identity_login_requests" ADD COLUMN "code_hash" text;--> statement-breakpoint
ALTER TABLE "app"."identity_login_requests" ADD COLUMN "user_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."identity_login_requests" ADD COLUMN "redirect_uri" text;--> statement-breakpoint
ALTER TABLE "app"."identity_login_requests" ADD COLUMN "challenge" text;--> statement-breakpoint
ALTER TABLE "app"."identity_sessions" ADD COLUMN "source" text DEFAULT 'web' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."identity_sessions" ALTER COLUMN "source" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "app"."agent_shares" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."files" ADD COLUMN "open_document" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."files" ADD COLUMN "mentioned_root_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."projects" ADD CONSTRAINT "projects_owner_id_identity_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "app"."identity_users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."project_preferences" ADD CONSTRAINT "project_preferences_user_id_identity_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."identity_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."project_preferences" ADD CONSTRAINT "project_preferences_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "projects_owner_idx" ON "app"."projects" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "project_preferences_project_idx" ON "app"."project_preferences" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE "app"."conversations" ADD CONSTRAINT "conversations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."identity_login_requests" ADD CONSTRAINT "identity_login_requests_user_id_identity_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."identity_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."agent_shares" ADD CONSTRAINT "agent_shares_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversations_project_idx" ON "app"."conversations" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "agent_shares_project_idx" ON "app"."agent_shares" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE "app"."identity_login_requests" ADD CONSTRAINT "identity_login_requests_code_hash_key" UNIQUE("code_hash");--> statement-breakpoint
ALTER TABLE "app"."agent_shares" ADD CONSTRAINT "agent_shares_subject_holder_key" UNIQUE NULLS NOT DISTINCT("agent_id","document_id","file_id","project_id","role_id","user_id","everyone");--> statement-breakpoint
ALTER TABLE "app"."conversations" ADD CONSTRAINT "conversations_root_check" CHECK (("app"."conversations"."title" is not null) = ("app"."conversations"."parent_id" is null) and ("app"."conversations"."updated_at" is not null) = ("app"."conversations"."parent_id" is null) and ("app"."conversations"."parent_id" is null or ("app"."conversations"."pinned_at" is null and "app"."conversations"."section_id" is null and "app"."conversations"."archived_at" is null and "app"."conversations"."project_id" is null)));--> statement-breakpoint
ALTER TABLE "app"."identity_login_requests" ADD CONSTRAINT "identity_login_requests_fields_check" CHECK ((row("app"."identity_login_requests"."state", "app"."identity_login_requests"."provider_id", "app"."identity_login_requests"."nonce", "app"."identity_login_requests"."code_verifier", "app"."identity_login_requests"."next") is not null and row("app"."identity_login_requests"."code_hash", "app"."identity_login_requests"."user_id", "app"."identity_login_requests"."redirect_uri", "app"."identity_login_requests"."challenge") is null) or (row("app"."identity_login_requests"."state", "app"."identity_login_requests"."provider_id", "app"."identity_login_requests"."nonce", "app"."identity_login_requests"."code_verifier", "app"."identity_login_requests"."next") is null and row("app"."identity_login_requests"."code_hash", "app"."identity_login_requests"."user_id", "app"."identity_login_requests"."redirect_uri", "app"."identity_login_requests"."challenge") is not null));--> statement-breakpoint
ALTER TABLE "app"."identity_sessions" ADD CONSTRAINT "identity_sessions_source_check" CHECK ("app"."identity_sessions"."source" in ('web', 'desktop'));--> statement-breakpoint
ALTER TABLE "app"."agent_shares" ADD CONSTRAINT "agent_shares_subject_check" CHECK (num_nonnulls("app"."agent_shares"."agent_id", "app"."agent_shares"."document_id", "app"."agent_shares"."file_id", "app"."agent_shares"."project_id") = 1);