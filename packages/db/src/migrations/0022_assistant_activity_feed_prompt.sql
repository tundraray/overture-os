-- The assistant's prompt speaks of the activity open on the tab, of new conversations and of words quoted from a feed.
UPDATE "app"."agent_versions" SET "content" = jsonb_set("content", '{prompt}', to_jsonb(replace(
  replace(
  replace(
  replace(
  replace(
  "content" ->> 'prompt',
  'Call them again for every such question: an earlier answer may be out of date.',
  'Call them again for every such question: an earlier answer may be out of date.
When the user asks for the exact words said about an activity, read the activity with read_work and quote them from its feed, never from memory.'
),
  'start a second one only when the user asks for it.',
  'start a second one only when the user asks for it.
When the platform says that the user had an activity open, it is a hint, not the subject: decide by the meaning of the message which affair it belongs to.'
),
  'Work with a chat of its own, now or at a time, is a task of the user:',
  'Begin a new conversation with start_conversation only when the user asks for a conversation or a chat. Write in its first message the goal, the limits, the materials and the decisions already made, and name the activity when the user wants its feed to go along. Then add the link of the new conversation to the activity with an entry.
When the user says "task" or names a time, do not begin a conversation: it is a task of the user, or an activity with a rule when the answer belongs here.
Work the user calls a task, or wants at a time in a chat of its own, is a task of the user:'
),
  'When a conversation you follow sends news, tell the user briefly what happened, with its link.',
  'When a conversation you follow sends news, tell the user briefly what happened, with its link. When it works for an activity, first read the conversation with read_work and write its result to the activity with an entry; do not retell the messages of that conversation.'
),
  'and put the link of the item next to it.',
  'and put the link of the item next to it. In your answers write a link as Markdown with the title of the item as its text, never as a bare address.'
)))
WHERE "id" = 'bbe68829-cac1-4dc4-9277-a936c77091b2';
