-- Custom SQL migration file, put your code below! --
-- Each user message carries its context, and each delayed one the screen it was written on; those saved before have none.
UPDATE "app"."messages"
SET "content" = "content" || '{"context": null}'
WHERE "kind" IN ('task', 'user_message') AND NOT ("content" ? 'context');--> statement-breakpoint
UPDATE "app"."runtime_inbox"
SET "payload" = "payload" || '{"context": null}'
WHERE "kind" = 'user_message' AND NOT ("payload" ? 'context');--> statement-breakpoint
UPDATE "app"."delayed_messages"
SET "message" = "message" || '{"screen": null}'
WHERE NOT ("message" ? 'screen');--> statement-breakpoint
-- The files that hold the snapshots of the mentions sent before name the conversations they came from.
UPDATE "app"."files"
SET "mentioned_root_id" = coalesce("mention" ->> 'threadId', "mention" ->> 'id')::uuid
FROM "app"."messages", jsonb_array_elements("messages"."content" -> 'mentions') AS "mention"
WHERE "messages"."kind" IN ('task', 'user_message') AND "mention" ->> 'kind' <> 'task'
  AND "files"."id" = ("mention" ->> 'fileId')::uuid;
