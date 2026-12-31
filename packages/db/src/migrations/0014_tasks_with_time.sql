DROP TABLE "app"."schedules" CASCADE;--> statement-breakpoint
DROP TABLE "app"."schedule_runs" CASCADE;--> statement-breakpoint
DROP TABLE "app"."tracker_task_conversations" CASCADE;--> statement-breakpoint
ALTER TABLE "app"."runtime_model_calls" DROP CONSTRAINT "runtime_model_calls_purpose_check";--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" DROP CONSTRAINT "tracker_tasks_priority_check";--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" DROP CONSTRAINT "tracker_tasks_status_check";--> statement-breakpoint
ALTER TABLE "app"."tracker_task_events" DROP CONSTRAINT "tracker_task_events_kind_check";--> statement-breakpoint
ALTER TABLE "app"."tracker_task_events" DROP CONSTRAINT "tracker_task_events_author_check";--> statement-breakpoint
ALTER TABLE "app"."tracker_task_events" DROP CONSTRAINT "tracker_task_events_content_check";--> statement-breakpoint
ALTER TABLE "app"."tracker_task_events" DROP CONSTRAINT "tracker_task_events_status_check";--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" DROP CONSTRAINT "tracker_tasks_parent_id_tracker_tasks_id_fk";--> statement-breakpoint
ALTER TABLE "app"."tracker_task_events" DROP CONSTRAINT "tracker_task_events_conversation_id_conversations_id_fk";--> statement-breakpoint
DROP INDEX "app"."tracker_tasks_parent_idx";--> statement-breakpoint
DROP INDEX "app"."tracker_task_events_conversation_idx";--> statement-breakpoint
ALTER TABLE "app"."tracker_task_events" ALTER COLUMN "text" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" DROP COLUMN "priority";--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" DROP COLUMN "due_date";--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" DROP COLUMN "labels";--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" DROP COLUMN "parent_id";--> statement-breakpoint
ALTER TABLE "app"."tracker_task_events" DROP COLUMN "kind";--> statement-breakpoint
ALTER TABLE "app"."tracker_task_events" DROP COLUMN "author";--> statement-breakpoint
ALTER TABLE "app"."tracker_task_events" DROP COLUMN "conversation_id";--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ALTER COLUMN "status" DROP NOT NULL;--> statement-breakpoint
CREATE TABLE "app"."tracker_task_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"conversation_id" uuid,
	"opened" boolean DEFAULT false NOT NULL,
	"answer_seq" integer,
	"refusal" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tracker_task_runs_refusal_check" CHECK ("app"."tracker_task_runs"."refusal" in ('agent_unavailable', 'conversation_closed', 'model_unavailable', 'not_accepted', 'interrupted')),
	CONSTRAINT "tracker_task_runs_outcome_check" CHECK (("app"."tracker_task_runs"."conversation_id" is null) = ("app"."tracker_task_runs"."refusal" is not null) and ("app"."tracker_task_runs"."conversation_id" is not null or (not "app"."tracker_task_runs"."opened" and "app"."tracker_task_runs"."answer_seq" is null)))
);--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" RENAME COLUMN "description" TO "instruction";--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ALTER COLUMN "instruction" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD COLUMN "rule" jsonb;--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD COLUMN "time_zone" text;--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD COLUMN "rule_set_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD COLUMN "ends_on" date;--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD COLUMN "next_run_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD COLUMN "paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD COLUMN "conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD COLUMN "new_chat_per_run" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD COLUMN "access" text DEFAULT 'read' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."tracker_task_runs" ADD CONSTRAINT "tracker_task_runs_task_id_tracker_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "app"."tracker_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."tracker_task_runs" ADD CONSTRAINT "tracker_task_runs_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "app"."conversations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."tracker_task_runs" ADD CONSTRAINT "tracker_task_runs_answer_fk" FOREIGN KEY ("conversation_id","answer_seq") REFERENCES "app"."messages"("conversation_id","seq") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tracker_task_runs_task_idx" ON "app"."tracker_task_runs" USING btree ("task_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "tracker_task_runs_conversation_idx" ON "app"."tracker_task_runs" USING btree ("conversation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tracker_task_runs_opened_idx" ON "app"."tracker_task_runs" USING btree ("conversation_id") WHERE "app"."tracker_task_runs"."opened";--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD CONSTRAINT "tracker_tasks_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "app"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD CONSTRAINT "tracker_tasks_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "app"."conversations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tracker_tasks_agent_idx" ON "app"."tracker_tasks" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "tracker_tasks_conversation_idx" ON "app"."tracker_tasks" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "tracker_tasks_due_idx" ON "app"."tracker_tasks" USING btree ("next_run_at") WHERE "app"."tracker_tasks"."next_run_at" is not null;--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD CONSTRAINT "tracker_tasks_access_check" CHECK ("app"."tracker_tasks"."access" in ('read', 'full'));--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD CONSTRAINT "tracker_tasks_rule_check" CHECK (num_nulls("app"."tracker_tasks"."rule", "app"."tracker_tasks"."time_zone", "app"."tracker_tasks"."rule_set_at") in (0, 3));--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD CONSTRAINT "tracker_tasks_next_run_check" CHECK ("app"."tracker_tasks"."next_run_at" is null or ("app"."tracker_tasks"."rule" is not null and not "app"."tracker_tasks"."paused"));--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD CONSTRAINT "tracker_tasks_new_chat_check" CHECK (not "app"."tracker_tasks"."new_chat_per_run" or "app"."tracker_tasks"."conversation_id" is null);--> statement-breakpoint
ALTER TABLE "app"."runtime_model_calls" ADD CONSTRAINT "runtime_model_calls_purpose_check" CHECK ("app"."runtime_model_calls"."purpose" in ('turn', 'compaction', 'task_run'));--> statement-breakpoint
ALTER TABLE "app"."tracker_tasks" ADD CONSTRAINT "tracker_tasks_status_check" CHECK ("app"."tracker_tasks"."status" in ('in_progress', 'needs_decision', 'done', 'failed', 'cancelled'));--> statement-breakpoint
ALTER TABLE "app"."tracker_task_events" ADD CONSTRAINT "tracker_task_events_status_check" CHECK ("app"."tracker_task_events"."status" in ('in_progress', 'needs_decision', 'done', 'failed', 'cancelled'));