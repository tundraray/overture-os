-- The assistant's prompt speaks of tasks and of activities with a time.
UPDATE "app"."agent_versions" SET "content" = jsonb_set("content", '{prompt}', to_jsonb(replace(
  replace(
  replace(
  replace(
  replace(
  "content" ->> 'prompt',
  'Later too, when you start an agent, a conversation or a schedule for an activity,',
  'Later too, when you start an agent or create a task for an activity,'
),
  'after you stopped its agents, conversations and schedules.',
  'after you stopped its agents and conversations and paused its tasks.'
),
  'To pass the user''s words to another conversation',
  'When the user wants to be reminded, or something checked or reported again and again in this conversation, give its activity a rule with manage_activity: at that time its goal comes here as a message, and you do it.
Work with a chat of its own, now or at a time, is a task of the user: read the tasks with list_tasks before you create or change one with manage_task, and never create a second task for the same thing.
Full access of a task is given only by the user in its form.
To pass the user''s words to another conversation'
),
  'call follow_conversation, also for the conversation of a tracker task you delegated.',
  'call follow_conversation, also for the chat of a task.'
),
  'and from the text of their schedule.',
  'and from the goal of an activity that comes at its time.'
)))
WHERE "id" = 'bbe68829-cac1-4dc4-9277-a936c77091b2';
