-- Custom SQL migration file, put your code below! --
-- The shipped plugins "Codex" and "Claude Code": each holds one agent the CLI on the user's computer answers for, so its
-- prompt, model, tools and skills are empty; `maxTurns` limits the calls of a model and means nothing here.
INSERT INTO "app"."agents" ("id", "kind", "name", "description", "offer_in_chat", "builtin_key", "plugin_id") VALUES
  ('d1b38552-79c4-4f09-bdbd-18762bb52109', 'plugin', 'Codex', 'Works on your computer under your own Codex sign-in: reads and changes the files of the chosen folder and runs commands there.', true, 'codex', NULL),
  ('b729dec6-4854-4314-93a5-92bb565924e6', 'agent', 'Codex', 'Works on your computer under your own Codex sign-in: reads and changes the files of the chosen folder and runs commands there.', true, NULL, 'd1b38552-79c4-4f09-bdbd-18762bb52109'),
  ('56cce2ce-0f3e-48ea-b083-df09bf8fb125', 'plugin', 'Claude Code', 'Works on your computer under your own Claude Code sign-in: reads and changes the files of the chosen folder and runs commands there.', true, 'claude_code', NULL),
  ('45195cfb-48db-4361-83c7-0ad377a02ee7', 'agent', 'Claude Code', 'Works on your computer under your own Claude Code sign-in: reads and changes the files of the chosen folder and runs commands there.', true, NULL, '56cce2ce-0f3e-48ea-b083-df09bf8fb125');--> statement-breakpoint
INSERT INTO "app"."agent_versions" ("id", "agent_id", "number", "content") VALUES
  ('f1a8a0db-7052-4206-90c6-7ae43c567d5c', 'b729dec6-4854-4314-93a5-92bb565924e6', 1, $content${
  "executor": "codex",
  "prompt": "",
  "servers": [],
  "model": null,
  "maxTurns": 1,
  "agents": [],
  "tools": [],
  "skills": []
}$content$::jsonb),
  ('c2abd94c-1525-438d-8c40-6eec2cac7afc', 'd1b38552-79c4-4f09-bdbd-18762bb52109', 1, $content${
  "records": [{ "recordId": "b729dec6-4854-4314-93a5-92bb565924e6", "versionId": "f1a8a0db-7052-4206-90c6-7ae43c567d5c" }],
  "servers": []
}$content$::jsonb),
  ('a165cfa8-6503-404f-92a8-d4ff9f92705b', '45195cfb-48db-4361-83c7-0ad377a02ee7', 1, $content${
  "executor": "claude_code",
  "prompt": "",
  "servers": [],
  "model": null,
  "maxTurns": 1,
  "agents": [],
  "tools": [],
  "skills": []
}$content$::jsonb),
  ('4f159419-a460-47e7-88df-317ee48b2cae', '56cce2ce-0f3e-48ea-b083-df09bf8fb125', 1, $content${
  "records": [{ "recordId": "45195cfb-48db-4361-83c7-0ad377a02ee7", "versionId": "a165cfa8-6503-404f-92a8-d4ff9f92705b" }],
  "servers": []
}$content$::jsonb);--> statement-breakpoint
UPDATE "app"."agents" SET "active_version_id" = "v"."id" FROM "app"."agent_versions" "v" WHERE "v"."agent_id" = "agents"."id" AND "agents"."id" IN ('d1b38552-79c4-4f09-bdbd-18762bb52109', 'b729dec6-4854-4314-93a5-92bb565924e6', '56cce2ce-0f3e-48ea-b083-df09bf8fb125', '45195cfb-48db-4361-83c7-0ad377a02ee7');
