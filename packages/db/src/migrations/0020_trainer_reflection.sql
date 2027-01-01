-- The trainer looks back at the runs for routine work of the agent and moves it into scripts.
UPDATE "app"."agent_versions" SET "content" = jsonb_set("content", '{prompt}', to_jsonb(replace(
  replace(
  "content" ->> 'prompt',
  'Criteria: each is one checkable statement',
  'Reflection: once you have read the past tasks, and after the report of every check, a fully successful one too, look back at the work of the agent and ask: what did it do again and again that needs no judgement? Answer from the calls of the runs, never from totals: the report of a check lists them in order, and past_tasks gives them as sequences for the past tasks in profile; open with read_past_task the runs whose work they do not explain. Look for code the agent wrote itself with run_code for the same job in several runs, the clearest case: it writes the same script anew each time; for one tool called for many different arguments, the same chain of calls in several runs, and data fetched only to be filtered, joined or counted by the model. For each such routine draft a read script, run it with try_script, and when it returns what the agent needs, propose a version that has the script and whose prompt tells the agent to call it instead of those calls; check it against the version without it. The script also returns what proves the answer, such as how many pages and items it read. When its version lost something the script could have returned, fix the script and check again. Keep the script only when the criteria still hold and cost, time or calls went down. The runs of a check are a sample of the tasks the user will give the agent every day: a routine seen in two of them comes back in all, so few runs or a low cost are no reason to leave it, and only the check of the version with the script tells whether it pays. Judgement stays with the model; work seen in one task only stays as it is. When the runs you read hold nothing to automate, say so in one sentence in your final answer, naming what they do instead.
Criteria: each is one checkable statement'
),
  '7. Make a version active with activate_version when it passed every test',
  'When every test passed, do the reflection above before you finish: open the runs, and when the agent wrote code or repeated calls for the same job, propose a version with a script for it and check it against version 1.
7. Make a version active with activate_version when it passed every test'
)))
WHERE "id" = 'e69e7675-75c1-407c-968b-829e1a2b228c';
