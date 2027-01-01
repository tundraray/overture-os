-- Deep research writes its brief into every assignment: a subagent sees only what it is given.
UPDATE "app"."agent_versions" SET "content" = jsonb_set("content", '{prompt}', to_jsonb(replace(
  "content" ->> 'prompt',
  'Every subagent gets the brief with its assignment, so never restate it.',
  'A subagent sees only what you write to it: close every description and every instruction below with the question, the boundaries and the result of the brief, changed by what you were told since.'
)))
WHERE "id" = 'a54fb6a9-ed53-4d3d-ab69-e275b65ecef8';
