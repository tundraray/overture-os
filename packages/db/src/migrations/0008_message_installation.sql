-- Custom SQL migration file, put your code below! --
-- Each message of the user names the computer it was written on; those saved before were written on none.
UPDATE "app"."messages"
SET "content" = "content" || '{"installationId": null}'
WHERE "kind" = 'user_message' AND NOT ("content" ? 'installationId');--> statement-breakpoint
UPDATE "app"."runtime_inbox"
SET "payload" = "payload" || '{"installationId": null}'
WHERE "kind" = 'user_message' AND NOT ("payload" ? 'installationId');--> statement-breakpoint
UPDATE "app"."delayed_messages"
SET "message" = "message" || '{"installationId": null}'
WHERE NOT ("message" ? 'installationId');
