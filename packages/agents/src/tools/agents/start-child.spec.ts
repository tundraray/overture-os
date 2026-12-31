import type { StepEffects } from '@overture-os/runtime';

import type { SessionStart } from '../../session/sessions';
import type { ToolCaller } from '../tool';

import { startChild, type StartChildRequest } from './start-child';

/** The task a child reads after its start with these answer fields. */
async function taskOf(
  answerFields: StartChildRequest['answerFields'],
): Promise<string | undefined> {
  const started: SessionStart[] = [];

  await startChild(
    {
      sessions: {
        ensureSession: async (_task, start) => {
          started.push(start);
        },
      },
      maxDepth: 3,
    },
    {
      effects: { spawn: async () => 'child-1' } as unknown as StepEffects,
      caller: {
        agentId: 'parent-1',
        ownerId: 'owner-1',
        depth: 0,
        attendance: { kind: 'user' },
        trackerTaskIds: [],
      } as unknown as ToolCaller,
      callId: 'call-1',
    },
    {
      run: {
        version: { kind: 'agent', content: { executor: 'model' } },
        subagent: null,
      } as StartChildRequest['run'],
      prompt: 'Assess the run.',
      description: 'judge',
      answerFields,
    },
  );

  return started[0]?.prompt;
}

// The platform checks the answer by its fields, so a child started without the rule loses an answer on guessing them.
describe('the task of a child names the fields of its answer', () => {
  it.each<[string, StartChildRequest['answerFields'], string]>([
    [
      'every field is named after the prompt, each on one line',
      [
        { name: 'score', description: 'A string from "0" to "4"' },
        { name: 'reason', description: 'Why\nthis score' },
      ],
      'Assess the run.\n\n' +
        'Answer with one JSON object and nothing else. Its fields, each a non-empty string:\n' +
        '- score: A string from "0" to "4"\n' +
        '- reason: Why this score',
    ],
    ['no fields leave the prompt as it is', undefined, 'Assess the run.'],
  ])('%s', async (_, answerFields, expected) => {
    expect(await taskOf(answerFields)).toBe(expected);
  });
});
