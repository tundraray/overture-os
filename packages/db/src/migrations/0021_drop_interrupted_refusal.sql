ALTER TABLE "app"."tracker_task_runs" DROP CONSTRAINT "tracker_task_runs_refusal_check";--> statement-breakpoint
ALTER TABLE "app"."delayed_messages" DROP CONSTRAINT "delayed_messages_refusal_check";--> statement-breakpoint
UPDATE "app"."delayed_messages" SET "refusal" = 'not_accepted' WHERE "refusal" = 'interrupted';--> statement-breakpoint
ALTER TABLE "app"."tracker_task_runs" ADD CONSTRAINT "tracker_task_runs_refusal_check" CHECK ("app"."tracker_task_runs"."refusal" in ('agent_unavailable', 'conversation_closed', 'model_unavailable', 'not_accepted'));--> statement-breakpoint
ALTER TABLE "app"."delayed_messages" ADD CONSTRAINT "delayed_messages_refusal_check" CHECK ("app"."delayed_messages"."refusal" in ('agent_unavailable', 'conversation_closed', 'model_unavailable', 'not_accepted'));