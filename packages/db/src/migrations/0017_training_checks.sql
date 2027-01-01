CREATE TABLE "app"."training_checks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"training_id" uuid NOT NULL,
	"versions" jsonb NOT NULL,
	"compared_version_id" uuid,
	"tasks" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."trainings" DROP CONSTRAINT "trainings_agent_check";--> statement-breakpoint
ALTER TABLE "app"."trainings" DROP CONSTRAINT "trainings_base_version_id_agent_versions_id_fk";
--> statement-breakpoint
ALTER TABLE "app"."trainings" DROP CONSTRAINT "trainings_activated_by_identity_users_id_fk";
--> statement-breakpoint
ALTER TABLE "app"."trainings" DROP CONSTRAINT "trainings_taken_agent_id_agents_id_fk";
--> statement-breakpoint
DROP INDEX "app"."trainings_base_version_idx";--> statement-breakpoint
DROP INDEX "app"."trainings_activated_by_idx";--> statement-breakpoint
DROP INDEX "app"."trainings_taken_agent_idx";--> statement-breakpoint
ALTER TABLE "app"."agent_versions" ADD COLUMN "base_version_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."trainings" ADD COLUMN "activations" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."training_checks" ADD CONSTRAINT "training_checks_id_conversations_id_fk" FOREIGN KEY ("id") REFERENCES "app"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."training_checks" ADD CONSTRAINT "training_checks_training_id_trainings_id_fk" FOREIGN KEY ("training_id") REFERENCES "app"."trainings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."training_checks" ADD CONSTRAINT "training_checks_compared_version_id_agent_versions_id_fk" FOREIGN KEY ("compared_version_id") REFERENCES "app"."agent_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "training_checks_training_idx" ON "app"."training_checks" USING btree ("training_id");--> statement-breakpoint
CREATE INDEX "training_checks_compared_version_idx" ON "app"."training_checks" USING btree ("compared_version_id");--> statement-breakpoint
ALTER TABLE "app"."agent_versions" ADD CONSTRAINT "agent_versions_base_version_id_agent_versions_id_fk" FOREIGN KEY ("base_version_id") REFERENCES "app"."agent_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_versions_base_version_idx" ON "app"."agent_versions" USING btree ("base_version_id");--> statement-breakpoint
ALTER TABLE "app"."trainings" DROP COLUMN "base_version_id";--> statement-breakpoint
ALTER TABLE "app"."trainings" DROP COLUMN "cap_usd";--> statement-breakpoint
ALTER TABLE "app"."trainings" DROP COLUMN "capped_at";--> statement-breakpoint
ALTER TABLE "app"."trainings" DROP COLUMN "round";--> statement-breakpoint
ALTER TABLE "app"."trainings" DROP COLUMN "round_started_at";--> statement-breakpoint
ALTER TABLE "app"."trainings" DROP COLUMN "base_replays";--> statement-breakpoint
ALTER TABLE "app"."trainings" DROP COLUMN "attempts";--> statement-breakpoint
ALTER TABLE "app"."trainings" DROP COLUMN "round_ends";--> statement-breakpoint
ALTER TABLE "app"."trainings" DROP COLUMN "activated_at";--> statement-breakpoint
ALTER TABLE "app"."trainings" DROP COLUMN "activated_by";--> statement-breakpoint
ALTER TABLE "app"."trainings" DROP COLUMN "tests";--> statement-breakpoint
ALTER TABLE "app"."trainings" DROP COLUMN "taken_agent_id";