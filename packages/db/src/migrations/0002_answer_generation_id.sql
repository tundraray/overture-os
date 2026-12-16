-- Custom SQL migration file, put your code below! --
-- Each model answer carries the id of the model call that wrote it; an answer written before the id existed gets one of its own.
UPDATE "app"."messages"
SET "content" = "content" || jsonb_build_object('generationId', gen_random_uuid()::text)
WHERE "kind" = 'model_answer' AND NOT ("content" ? 'generationId');
